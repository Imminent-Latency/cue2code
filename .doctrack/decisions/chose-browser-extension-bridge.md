---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/leetcode-bridge-and-catalog]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/assessment-and-recording]]"
last_updated: 2026-12-29
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Browser Extension Bridge"
summary: "Implement a Manifest V3 Chrome extension (Cue2Code Local Bridge, v0.1.10, spikes/leetcode/extension/) communicating with the local web app (http://127.0.0.1:4318 / http://localhost:4318) via chrome.runtime.onMessageExternal (protocol: 1), paired with typed client probes (lib/browser.ts, lib/leetcode-bridge.ts, lib/aoc-bridge.ts)."
---

# Decision: Chose Browser Extension Bridge

> [!abstract] At a glance
> Using a Manifest V3 browser extension (`spikes/leetcode/extension/`) lets Cue2Code run judge submits and read authenticated LeetCode or AoC state through the user's regular browser cookies without ever exporting credentials to SQLite or Node. Scoped `declarativeNetRequest` headers and serialized `chrome.storage.local` journals keep judge requests idempotent.

## Status
**Accepted**

## Context
Cue2Code executes LeetCode Run/Submit judge requests, fetches premium/authenticated LeetCode problem metadata, and loads personal Advent of Code 2026 inputs and submits answers on behalf of a local learner. These platforms authenticate via HTTP-only/session browser cookies (`LEETCODE_SESSION` + `csrftoken` on `leetcode.com`; `session` on `adventofcode.com`), enforce CSRF and `Origin`/`Referer` header checks on `POST` judge endpoints, and sit behind Cloudflare/anti-bot checks.

We needed an integration transport that:
- Never copies, exports, or stores raw `LEETCODE_SESSION` or AoC `session` cookies on the Next.js server or in SQLite.
- Works seamlessly with the learner's existing regular Chromium browser profile without requiring hidden browser tabs, content scripts, or automated headless browsers.
- Enforces idempotent, non-retrying judge execution (`sending` → `judging` → `complete`/`unknown`) so interrupted network calls never accidentally double-submit.
- Handles sign-in state changes cleanly without `Cross-Origin-Opener-Policy` (COOP) popup-polling breakage.

## Decision
Implement a **Manifest V3 Chrome extension (`Cue2Code Local Bridge`, v`0.1.10`, `spikes/leetcode/extension/`)** communicating with the local web app (`http://127.0.0.1:4318` / `http://localhost:4318`) via `chrome.runtime.onMessageExternal` (`protocol: 1`), paired with typed client probes (`lib/browser.ts`, `lib/leetcode-bridge.ts`, `lib/aoc-bridge.ts`):

- **Zero credential export**: `BrowserSession` and `AocBrowserSession` run `fetch(..., { credentials: "include", cache: "no-store", redirect: "error" })` inside the MV3 service worker so Chromium attaches session cookies automatically. The extension inspects only `csrftoken` (for `x-csrftoken` header injection) and cookie presence/change events (`chrome.cookies.onChanged`) without persisting or returning session cookie values.
- **Scoped declarativeNetRequest rules (`JudgeHeaders`)**: For judge `POST`s (`/interpret_solution/`, `/submit/`) and AoC `/answer` `POST`s, `chrome.declarativeNetRequest.updateSessionRules` installs a temporary rule (`ruleId = 1` / `aocRuleId = 2`) scoped strictly to `initiatorDomains: [extensionId]`, `requestMethods: ['post']`, `resourceTypes: ['xmlhttprequest']`, and exact `urlFilter` to supply required `Origin` and `Referer` headers, cleaning up in `finally`.
- **Origin-restricted RPC & serialized idempotent journal**: `Bridge.checkSender()` restricts callers to top-level (`frameId === 0`), non-incognito tabs at `http://127.0.0.1:4318` or `http://localhost:4318`. Commands are allowlisted (`ping`, `status`, `list`, `problem`, `start`, `job`, `verify`, `recent`, `openAuthWindow`, `closeAuthWindow`, and AoC 2026 ops) and serialized on `Bridge.queue`, persisting `job:{idempotencyKey}` records with SHA-256 payload fingerprints in `chrome.storage.local` and verifying submitted code readback via GraphQL.
- **Extension-managed auth popups**: `openAuthWindow` / `closeAuthWindow` manage a centered login/verification popup window and auto-close it when `chrome.cookies.onChanged` detects login, avoiding COOP restrictions that block `window.open` inspection from the app page.
- **Deterministic extension ID**: `spikes/leetcode/tools/prepare-extension.mjs` pins a 2048-bit RSA public key in `manifest.json` so the extension ID (`lodbloofininlhaelhppdkahkfiglmbm`) remains stable across builds without storing a private signing key.

```mermaid
sequenceDiagram
    participant App as bridge-client-and-alerts
    participant SW as chrome-extension-bridge
    participant DNR as judge-headers
    participant Site as leetcode.com / adventofcode.com

    App->>SW: chrome.runtime.sendMessage({ protocol: 1, op, args })
    SW->>SW: checkSender(127.0.0.1:4318) + enqueue
    SW->>DNR: install scoped Origin/Referer session rule
    SW->>Site: fetch(credentials include, x-csrftoken)
    DNR-->>SW: finally remove session rule
    SW-->>App: sanitized JSON / verdict / typed errorCode
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Pasting `LEETCODE_SESSION` / `csrftoken` / AoC `session` cookies into Cue2Code backend | Works in any browser (Safari, Firefox, Electron) without installing an extension | Forces users to dig through DevTools for sensitive auth cookies; stores raw session secrets on disk/server; breaks when cookies rotate or Cloudflare challenges trigger | Violates the core invariant ("no LeetCode credentials on backend" in `IMPLEMENTATION.md`), degrades UX, and creates credential-leak risk |
| Headless Playwright / Puppeteer browser automation on the backend | Full DOM control; can execute page scripts directly | Requires maintaining a separate logged-in automated browser profile, fights Cloudflare/anti-bot verification, and was explicitly tried and removed in early spikes (`spikes/leetcode/README.md`) | Fragile against anti-bot gates, duplicates login sessions, and bloats runtime dependencies |
| Content scripts + hidden background LeetCode/AoC tabs | Uses the browser's active session without DNR rules | Requires keeping hidden tabs open, injects scripts into third-party DOMs, and breaks if the user closes the tab | MV3 service worker + `declarativeNetRequest` works cleanly with zero open LeetCode/AoC tabs |
| Server-side authenticated HTTP proxy | Centralizes request logic in Next.js API routes | Still requires shipping raw user cookies to the Node server | Fails the zero-backend-credential boundary |

## Consequences
- **Chromium browser requirement for live judging**: Authenticated LeetCode Run/Submit and personal AoC input/submit require a Chromium-based browser with `spikes/leetcode/extension` loaded (non-Chromium browsers classify as `"unsupported-browser"` in `lib/leetcode-bridge.ts` and `lib/aoc-bridge.ts`, though public AoC calendar/day reading and offline `demoProblem` sandbox still work).
- **One-time developer-mode load & reload discipline**: Users must load the unpacked `spikes/leetcode/extension` directory and reload it after extension updates (`prepare-extension.mjs` syncs `client.mjs` and `aoc-client.mjs`). Client probes inspect version capabilities (`0.1.4` fallback, `0.1.7` minimum for C++23 LeetCode judging, `0.1.10` minimum for AoC 2026).
- **Clear failure diagnostics without secret leakage**: Non-OK responses are inspected inside the worker (`rejectionDetail()` capped at 8,192 bytes) and surfaced only as typed states (`signed-out`, `verification-required`, `rate-limited`, `permissions-missing`, `extension-outdated`) rather than raw HTML or cookie data.

## Related Documentation
- [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]
- [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]]
- [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]]
- [[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]
- [[references/imported/spikes-leetcode-README|spikes/leetcode README]]
- [[references/imported/IMPLEMENTATION|Implementation Log]]

## Request rules are a required permission

`declarativeNetRequestWithHostAccess` is a required permission. Site access, `cookies`, and `nativeMessaging` stay optional. Version 0.5.2 made request rules optional too, and Run and Submit hung on new installs.

Chromium starts its request-rule call queue in `RulesMonitorService::OnExtensionLoaded`, and only when the extension already has the permission. If the user grants it later, `updateSessionRules` stays pending until the extension or browser restarts. This was reproduced in Chromium 160, and Chromium 159 has the same code.

| Alternative | Why rejected |
|-------------|--------------|
| Keep the permission optional and call `chrome.runtime.reload()` after the grant | Closes the setup page while the user is granting access and drops open agent connections |
| Keep the permission optional and rely on the 5-second limit | The first Run after every new install would still fail |

The 5-second limit in `JudgeHeaders` stays as a second safeguard, so any other stall fails with an error and later requests still run.

## Firefox transport and release channels

Firefox uses a top-frame content script because its WebExtensions API does not accept direct runtime messages from web pages. Packaging separates the browser entry points and preserves the existing RPC envelope and origin checks. A single shared manifest would impose Firefox’s content-script permissions on Chromium, so the packager builds separate manifests. The native ACP relay stays on Chromium.

Manual update checks compare against packages attached to stable GitHub releases. Store checks use the browser’s updater or the public AMO listing. Comparing every install against the manifest in a checkout can advertise a version that is still in store review or has no downloadable manual package.
