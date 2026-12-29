---
feature: "[[features/leetcode-bridge-and-catalog]]"
type: component
files:
  - spikes/leetcode/client.mjs
  - spikes/leetcode/aoc-client.mjs
  - spikes/leetcode/systemscheck-client.mjs
  - spikes/leetcode/extension/manifest.json
  - spikes/leetcode/extension/permission-scopes.mjs
  - spikes/leetcode/extension/setup.html
  - spikes/leetcode/extension/setup.css
  - spikes/leetcode/extension/setup.mjs
  - spikes/leetcode/extension/background.mjs
  - spikes/leetcode/extension/chromium-background.mjs
  - spikes/leetcode/extension/firefox-background.html
  - spikes/leetcode/extension/firefox-content.js
  - spikes/leetcode/extension/bridge.mjs
  - spikes/leetcode/extension/browser-session.mjs
  - spikes/leetcode/extension/client.mjs
  - spikes/leetcode/extension/aoc-client.mjs
  - spikes/leetcode/extension/systemscheck-client.mjs
  - spikes/leetcode/extension/judge-headers.mjs
  - spikes/leetcode/extension/origins.mjs
  - spikes/leetcode/extension/acp-relay.mjs
  - spikes/leetcode/tools/prepare-extension.mjs
  - spikes/leetcode/tools/generate-icons.mjs
  - spikes/leetcode/tools/package-extension.mjs
last_updated: 2026-12-29
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
implements:
  - "[[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]"
related:
  - "[[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]]"
  - "[[references/imported/spikes-leetcode-README|spikes/leetcode README]]"
aliases:
  - "Chrome Extension Bridge"
summary: "Implements the MV3 Chrome/Firefox extension (Cue2Code Bridge v0.5.5), icon/packaging scripts, origin-guarded RPC bridge for LeetCode, AoC 2026, Systems Check, and Local Ollama access, and Chromium Native Messaging ACP relay."
---

# Chrome Extension Bridge

> [!abstract] At a glance
> This MV3 extension injects browser session cookies via credentialed worker fetches so Cue2Code never handles raw auth tokens across origins. It serializes requests on a local queue, tracks judge jobs in `chrome.storage.local`, and relays ACP traffic on Chromium.

## Responsibility
Implements the Manifest V3 Chromium and Firefox extension (`Cue2Code Bridge`, v`0.5.5`), PNG icons, and build/packaging scripts, exposing (a) an origin-restricted `chrome.runtime.onMessageExternal` RPC bridge so the Cue2Code web app (`https://cue2code.com` and local dev) can query LeetCode, Advent of Code 2026, Systems Check, and loopback Local Ollama endpoints using browser-managed permissions and session cookies without exporting tokens, and (b) an origin-restricted `chrome.runtime.onConnectExternal` Native Messaging ACP/MCP relay (`cue2code-acp-v1`) so local or hosted Cue2Code pages can drive the local companion host (`com.cue2code.acp`) without a local webserver.

## Architecture & Key Symbols

### `spikes/leetcode/extension/manifest.json`, `origins.mjs`, `prepare-extension.mjs`, `generate-icons.mjs` & `package-extension.mjs`
- **`manifest.json`**: MV3 Chromium service worker (`chromium-background.mjs`, `"type": "module"`), `"homepage_url": "https://cue2code.com"`, `"icons"` (`16`/`32`/`48`/`128` PNGs under `extension/icons/`), `"minimum_chrome_version": "120"`, `"incognito": "not_allowed"`, pinned dev RSA public `key` (`lodbloofininlhaelhppdkahkfiglmbm`).
  - **Permissions**: Install with `storage` and request rules (`declarativeNetRequestWithHostAccess`). Cookie access (`cookies`, requested for LeetCode only) and `nativeMessaging` are optional. Keep request rules required: see [[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]].
  - **Optional Host Permissions**: `https://leetcode.com/*`, `https://adventofcode.com/*`, `https://systemscheck.dev/*`, `http://127.0.0.1/*`, `http://localhost/*` (zero eager `host_permissions`).
  - **Externally Connectable**: `http://127.0.0.1/*`, `http://localhost/*`, `https://cue2code.com/*`, plus any `--origin https://...` entries configured via `prepare-extension.mjs`.
  - **CSP**: `script-src 'self'; object-src 'none'; connect-src https://leetcode.com https://adventofcode.com https://systemscheck.dev http://127.0.0.1:* http://localhost:*`.
- **`origins.mjs`**: Generated module exporting `ALLOWED_ORIGINS` (`http://127.0.0.1:4318`, `http://localhost:4318`, `https://cue2code.com`, plus validated `--origin https://...` targets) consumed by `bridge.mjs`'s `checkSender()`.
- **`prepare-extension.mjs`**: Syncs client sources, derives the dev extension ID, updates `externally_connectable.matches` and `extension/origins.mjs`, copies `client.mjs` / `aoc-client.mjs` into `extension/`, and writes `spikes/leetcode/public/extension-config.js`.
- **`generate-icons.mjs`**: Deterministic pure-Node SDF PNG + SVG generator producing `16`, `32`, `48`, and `128` px dark terminal (`>_`) icons under `extension/icons/` plus `tools/extension-icon.svg`. The same command renders the web app’s 32, 48, 180, 192, and 512px PNGs under `public/brand/` using the same artwork.
- **`package-extension.mjs` (`npm run leetcode:extension:pack`)**: Validates icons and required extension files, then writes root-level `cue2code-bridge-v<version>-chrome-web-store.zip` (strips `"key"` for CWS upload), `cue2code-bridge-v<version>-sideload.zip` (keeps `"key"` for deterministic Load Unpacked / GitHub Release beta installs), a Firefox ZIP for AMO upload or temporary testing, and `SHA256SUMS.txt` into `spikes/leetcode/results/extension-dist/` (or `--out <dir>`).

### Firefox package

The packager replaces the Chromium service worker declaration with a Firefox event page and its content-script transport. The stable signing ID is `bridge@cue2code.com` and the minimum desktop version is 142. Firefox requires the request-rule API at install time. LeetCode and Advent of Code host and cookie access are requested separately from the setup page. The extension URL host is a per-install Firefox UUID and scopes header rules to requests from this extension. The native ACP relay remains Chromium-only.

### Bridge setup page

`setup.html`, `setup.css`, and `setup.mjs` list each site and local connector, and you allow or remove each one separately through `chrome.permissions`. LeetCode sits alone under "Coding practice" with the accent "Allow access" button. Puzzle sites and local AI carry `data-optional`: an "Optional" tag and a neutral "Add" button. Anything without access reads "Not added". Both `AocBrowserSession` and `SystemsCheckBrowserSession` skip the optional `cookies` API pre-check when `cookies` permission is unavailable and rely on `credentials: 'include'` + HTTP status/`/login` redirect checks. See [[guides/setup|Setup]].

### `spikes/leetcode/extension/background.mjs` & `acp-relay.mjs`
- Instantiates `JudgeHeaders` (`chrome.declarativeNetRequest`, extension URL hostname), `BrowserSession`, `AocBrowserSession`, `LeetCodeClient`, `AocClient`, `Bridge` (`chrome.storage.local`, `chrome.windows`, `chrome.tabs`), and `createAcpRelay` (`chrome.runtime.connectNative`).
- **`chrome.cookies.onChanged`**: Inspects only cookie `name` (`LEETCODE_SESSION` on `leetcode.com`, `session` on `adventofcode.com`), `domain`, and `!changeInfo.removed` (never reads or persists cookie values) to trigger `bridge.onSessionCookieDetected()` or `bridge.onAocSessionCookieDetected()`.
- **`chrome.runtime.onConnectExternal` (`acp-relay.mjs`)**: Validates `port.name === 'cue2code-acp-v1'` and `checkSender(port.sender)`, enforces a single active tab lock, spawns Chrome Native Messaging host `'com.cue2code.acp'`, validates incoming page envelopes (`select_provider`, `acp`, `browser_tool_result`, max `512 * 1024` bytes), and tears down both ends cleanly on disconnect.
- **`chrome.runtime.onMessageExternal`**:
  - Fast-paths `protocol === 1` `diagnostics` and `judgeDiagnostics` after `checkSender(sender)`, returning `{ ok: true, data: { version, hasCsrfCookie, hasAocSessionCookie, leetcodePermission, aocPermission, judgeHeaderPermission, acpRelay, nativeMessagingPermission, requests, headerCleanupFailed } }`.
  - Routes all other messages through `bridge.dispatch(message, sender)`, augmenting `ping` responses with manifest `version`, `acpRelay: true`, `nativeMessagingPermission`, cookie presence flags, and Chrome permission booleans. Maps errors to `{ ok: false, error, errorCode }` (`UNTRUSTED_CALLER`, `DIAGNOSTICS_ERROR`, `BRIDGE_ERROR`, or session `error.code`).

### `spikes/leetcode/extension/bridge.mjs`
- **Caller Validation (`checkSender`)**: Requires `sender.url` origin in `ALLOWED_ORIGINS` (`http://127.0.0.1:4318`, `http://localhost:4318`, `https://cue2code.com`, or extra configured origins), `sender.frameId === 0`, integer `sender.tab?.id`, and `!sender.tab?.incognito`. Rejects messages unless `protocol === 1`, `typeof op === 'string'`, and serialized JSON length `<= 250000`.
- **Serialized Execution Queue (`Bridge.queue`)**: Chains every `dispatch`, `onSessionCookieDetected`, and `onAocSessionCookieDetected` onto `this.queue` so concurrent Run/Submit/auth-close operations never race the `chrome.storage.local` journal.
- **Auth Popup Management (`openAuthWindow`, `closeAuthWindow`)**:
  - Modes: `login` (`https://leetcode.com/accounts/login/`), `verify` (`https://leetcode.com/`), `aoc-login` (`https://adventofcode.com/2026/auth/login`).
  - Persists active popup state under `ui:authWindow` (`windowId`, `mode`, `callerWindowId`, `callerTabId`); reuses/focuses an existing popup of the same mode, closes mismatched ones, and restores focus to the caller window/tab on close (removing `ui:authWindow` when `storage.remove` exists, or clearing to `null`).
  - Auto-closes when `status` / `aocStatus` sees `isSignedIn: true`, or when `cookies.onChanged` detects the corresponding login cookie and verifies session status.
- **RPC Operations (`handle`)**:
  - `ping` → `{ protocol: 1, transport: 'extension-service-worker', requiresLeetCodeTab: false }`.
  - `openAuthWindow`, `closeAuthWindow`, `status`, `list` (validates `skip >= 0`, `1 <= limit <= 100`, `search.length <= 100`, `difficulty`, `tag`, `orderBy`), `problem` (validates slug `/^[a-z0-9-]+$/`).
  - `start`, `job` (`poll`), `verify`, `recent` (returns up to 20 non-null `job:` records for the signed-in `account.username` sorted by `createdAt` desc).
  - AoC ops: `aocStatus`, `aocCalendar`, `aocDay`, `aocInput`, `aocSubmit` (all locked to `year === 2026`, `1 <= day <= 25`, `level` `1 | 2`, single-line answer `1..500` chars).
- **Idempotent Judge Journal (`start`, `poll`, `verify`)**:
  - Keys records as `job:{idempotencyKey}` (`key` length `16..100`, `^[\w-]+$`).
  - Computes `fingerprint = SHA-256(JSON.stringify({ kind, slug, code, input }))` (including `lang` when `lang !== 'java'`). Replaying the same `idempotencyKey` returns the stored record (marking interrupted `sending` jobs as `unknown`) and rejects mismatched `account` or `fingerprint`.
  - Enforces max `1` active `judging` job per account (scanning strictly `job:` keys and ignoring non-job/null storage entries such as `ui:authWindow`) and max `100` `job:` records in `chrome.storage.local`.
  - Writes `state: 'sending'` before issuing the `POST` (`client.execute`), transitions to `state: 'judging'` with `remoteId` on valid response (or `state: 'unknown'` on error — never auto-retries a write).
  - `poll(id)` filters remote `/check/` fields through `resultKeys` allowlist (`state`, `status_code`, `status_msg`, `correct_answer`, `code_answer`, `expected_code_answer`, `code_output`, `compare_result`, `total_correct`, `total_testcases`, `status_runtime`, `status_memory`, compile/runtime errors, `std_output*`, `elapsed_time`, `task_finish_time`), finalizing `SUCCESS`/`FAILURE` into `state: 'complete'` with `summary.verdict`.
  - `verify(id)` fetches `client.submission(job.remoteId)` via GraphQL and compares `SHA-256(remote.code)` against `job.sourceSha256` plus `questionId`.

### `spikes/leetcode/extension/browser-session.mjs` & `spikes/leetcode/extension/judge-headers.mjs`
- **`BrowserSession`**:
  - Allowlists only `/graphql/`, `/problems/{slug}/(interpret_solution|submit)/`, and `/submissions/detail/{id}/check/` (validated by `isRemoteJudgeId`).
  - `hasCsrfCookie()` checks `cookies.get({ url: 'https://leetcode.com/', name: 'csrftoken' })`; `POST` requests attach `x-csrftoken` (throwing `CSRF_MISSING` when `authenticated: true` and missing).
  - Uses `credentials: 'include'`, `cache: 'no-store'`, `redirect: 'error'`, and `AbortSignal.timeout(20000)` (`12000` in `diagnostics()`).
  - **`rejectionDetail(response)`**: Streams at most `8192` bytes from non-OK responses to classify Referer/Origin/CSRF failures, Cloudflare challenges (`VERIFICATION_REQUIRED`), auth errors (`SIGNED_OUT`), and `429` (`RATE_LIMITED`) inside the worker without ever exposing raw HTML/headers/cookies to the app. Non-JSON 2xx responses also throw `VERIFICATION_REQUIRED`.
  - **`diagnostics()` / `judgeDiagnostics()`**: Probes `GraphQL GET`, `GraphQL POST`, and empty-body `interpret_solution`/`submit` validation on `two-sum` without sending user code.
- **`AocBrowserSession`**:
  - Allowlists `/2026` and `/2026/day/{1..25}[/input|/answer]` (`POST` restricted to `/answer` with `application/x-www-form-urlencoded`).
  - Checks `session` cookie presence via `hasSessionCookie()` when `authenticated: true`; maps HTTP `400` → `SIGNED_OUT`, `404` → `NOT_FOUND`, `429` → `RATE_LIMITED`.
- **`JudgeHeaders`**:
  - Uses `chrome.declarativeNetRequest.updateSessionRules` on a serialized promise queue with fixed rule IDs (`ruleId = 1` for LeetCode via `judgeHeaderRule`, `aocRuleId = 2` for AoC via `aocHeaderRule`).
  - Scopes header overrides (`Origin` + `Referer`) strictly to `initiatorDomains: [extensionId]`, `requestMethods: ['post']`, `resourceTypes: ['xmlhttprequest']`, and exact `urlFilter`. Removes rules in `finally`, recording `cleanupFailed` without masking an already-returned judge ID.
  - `_updateRules` gives each rule update 5 seconds. A stalled install rejects with `HEADER_RULES_STALLED` before anything is sent, so `Bridge.queue` moves on. All four session classes pass that code through instead of reporting `NETWORK_ERROR`.

### `spikes/leetcode/client.mjs` & `spikes/leetcode/aoc-client.mjs` (plus `extension/` copies)
- **`LeetCodeClient` & `isRemoteJudgeId`**:
  - `isRemoteJudgeId(value)` validates safe positive integers or `<= 200`-char `^[\w-]+(?:\.[\w-]+)*$` strings (supporting fractional `runcode_...` IDs without path traversal).
  - Wraps GraphQL operations `globalData` (`status`), `problemsetQuestionList` (`list`), `questionData` (`problem`), and `submissionDetails` (`submission`), plus REST endpoints `interpret_solution`/`submit` (`execute` for `'java' | 'cpp'`) and `/submissions/detail/{id}/check/` (`result`).
  - `problem(slug)` parses `metaData` JSON, slices `exampleTestcases || sampleTestCase` by `metadata.params.length` (unless `metadata.systemdesign`), extracts `javaStarter` and `cppStarter`, and sets `locked: !q.content`.
- **`AocClient` & HTML Parsers**:
  - Exports `AOC_YEAR = 2026`, `AOC_ORIGIN = 'https://adventofcode.com'`, `AOC_LOGIN_URL = 'https://adventofcode.com/2026/auth/login'`, `AOC_DEFAULT_DAYS = 12`.
  - `decodeHtmlEntities` (DOM-free for MV3 workers and Node), `parseAocCalendar` (extracts user header, `calendar-verycomplete`/`calendar-complete` stars, `calendar-day*` locked day count, `server_eta` & `key` countdown), `extractAocExamples` (up to 10 deduplicated `<pre><code>` blocks), `parseAocDay` (Part 1/2 `<article class="day-desc">`, solved answers, stars, examples), and `parseAocSubmitResponse` (verdicts `correct`, `already-solved`, `too-low`, `too-high`, `wrong`, `rate-limited` with `waitSeconds` extraction).

## Internal Logic

```mermaid
sequenceDiagram
    participant App as bridge-client-and-alerts
    participant BG as background.mjs
    participant BR as bridge.mjs
    participant LC as LeetCodeClient / AocClient
    participant JH as judge-headers.mjs
    participant BS as browser-session.mjs

    App->>BG: chrome.runtime.sendMessage(extensionId, { protocol: 1, op, args })
    BG->>BR: checkSender(sender) + dispatch()
    BR->>BR: enqueue on Bridge.queue
    BR->>LC: problem() / execute() / day() / submit()
    LC->>BS: request() or requestText()
    BS->>JH: run() / runAoc() installs DNR session rule
    JH->>BS: fetch(credentials include, x-csrftoken)
    JH-->>JH: finally removeRuleIds (sets cleanupFailed on error)
    BS-->>LC: sanitized JSON or parsed HTML / typed bridgeError
    LC-->>BR: result or job state saved to chrome.storage.local
    BR-->>BG: response payload
    BG-->>App: { ok, data } or { ok, error, errorCode }
```

