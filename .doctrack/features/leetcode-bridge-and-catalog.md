---
feature: leetcode-bridge-and-catalog
type: feature
doctrack_version: "4.1.0"
files:
  - spikes/leetcode/client.mjs
  - spikes/leetcode/aoc-client.mjs
  - spikes/leetcode/extension/manifest.json
  - spikes/leetcode/extension/permission-scopes.mjs
  - spikes/leetcode/extension/setup.html
  - spikes/leetcode/extension/setup.css
  - spikes/leetcode/extension/setup.mjs
  - spikes/leetcode/extension/background.mjs
  - packages/companion/src/server.mjs
  - packages/companion/src/security.mjs
  - packages/companion/src/protocol.mjs
  - packages/companion/src/cli.mjs
  - tools/cue2code-acp-host.mjs
  - tools/setup-acp-companion.mjs
  - spikes/leetcode/extension/bridge.mjs
  - spikes/leetcode/extension/browser-session.mjs
  - spikes/leetcode/extension/client.mjs
  - spikes/leetcode/extension/aoc-client.mjs
  - spikes/leetcode/extension/judge-headers.mjs
  - spikes/leetcode/tools/prepare-extension.mjs
  - spikes/leetcode/tools/generate-icons.mjs
  - spikes/leetcode/tools/package-extension.mjs
  - lib/leetcode-bridge.ts
  - lib/local-acp-bridge.ts
  - lib/connection-alerts.ts
  - lib/browser.ts
  - lib/leetcode-support.ts
  - lib/catalog-sync.ts
  - lib/history-seed.ts
  - app/api/catalog-sync/route.ts
  - app/api/library/route.ts
  - components/problem-catalog.tsx
  - components/problem-description.tsx
  - components/practice-library.tsx
  - playwright.config.ts
  - e2e/extension-chromium.spec.ts
  - e2e/extension-firefox.spec.ts
  - e2e/app.spec.ts
  - .github/workflows/e2e.yml
last_updated: 2026-12-20
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "LeetCode Bridge and Catalog"
summary: "Connects Cue2Code to LeetCode and AoC 2026 via an MV3 extension without exporting session cookies, while powering problem browsing, catalog sync, Java/C++ support-type LSP injection, and saved practice libraries."
---

# LeetCode Bridge and Catalog

> [!abstract] At a glance
> An MV3 extension keeps session cookies inside the browser while proxying GraphQL, REST, and Native Messaging ACP requests for Cue2Code. On the app side, this feature handles problem discovery, HTML sanitization, Java/C++ helper-type synthesis for local LSPs, and saved library exports.

## Purpose
Bridges the Cue2Code web app (`https://cue2code.com` and local dev) to the user's authenticated browser sessions on LeetCode and Advent of Code 2026 via an MV3 Chrome extension (`Cue2Code Bridge`, v`0.5.3`) without ever exporting login cookies, powers the live problem catalog and sanitized problem descriptions, syncs catalog metadata into local SQLite, extracts LeetCode helper types (`ListNode`, `TreeNode`, `Node`, API classes) for local Java/C++ LSPs, and manages the saved practice session library, backups, and JSON exports.

## Architecture

```mermaid
flowchart TD
    EXT[chrome-extension-bridge] --> BCA[bridge-client-and-alerts]
    BCA --> PCU[problem-catalog-ui]
    BCA --> CSS[catalog-sync-and-support]
    CSS --> PLH[practice-library-and-history]
    BCA --> PLH
    BCA --> WSR[workspace-shell-and-routing]
    EXT --> AOC[advent-of-code-workbench]
    EXT --> ASR[assessment-and-recording]
    CSS --> EDL[editor-and-languages]
    CSS --> RMP[ratings-memory-and-prescription]
    CSS --> STP[storage-and-profiles]
    class EXT,BCA,PCU,CSS,PLH,WSR,AOC,ASR,EDL,RMP,STP internal-link;
```

### Components
- [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]] — MV3 service worker with zero eager `host_permissions` and lazy `optional_permissions` / `optional_host_permissions` for LeetCode, AoC, Systems Check & Local Ollama (`background.mjs`, `bridge.mjs`, `browser-session.mjs`, `judge-headers.mjs`), canonical GraphQL/HTML clients (`client.mjs`, `aoc-client.mjs`, `systemscheck-client.mjs`), `prepare-extension.mjs` build sync, and optional `@cue2code/companion` loopback CLI + `tools/cue2code-acp-host.mjs` pinned-config local bridge.
- [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]] — Typed `chrome.runtime.sendMessage` client (`lib/browser.ts`), connection state probes (`lib/leetcode-bridge.ts`, `lib/local-acp-bridge.ts`, `lib/extension-setup.ts`), auth popup watchers, and start-blocker / alert builders (`lib/connection-alerts.ts`), plus `ConnectionsView` (`Connected sites` vs `Local AI & agents` `SectionSwitch` + explicit `Test companion` action).
- [[components/leetcode-bridge-and-catalog/catalog-sync-and-support|Catalog Sync and Support]] — Catalog page ingestion (`lib/catalog-sync.ts`, `app/api/catalog-sync/route.ts`), library export/backup/import-preview API (`app/api/library/route.ts`), imported coaching seeds (`lib/history-seed.ts`), and Java/C++ helper extraction & LSP line-offset wrapping (`lib/leetcode-support.ts`).
- [[components/leetcode-bridge-and-catalog/problem-catalog-ui|Problem Catalog UI]] — Debounced problem search/difficulty/pagination view (`components/problem-catalog.tsx`) and `DOMPurify`-sanitized, example-card-grouped problem statement renderer (`components/problem-description.tsx`). The renderer handles an empty sanitizer result and loads diagrams directly from approved LeetCode origins.
- [[components/leetcode-bridge-and-catalog/practice-library-and-history|Practice Library and History]] — Practice/test/preview session browser (`PracticeLibrary`), staged Pages preview (`ImportPreview`), full attempt replay/judge/coaching inspector (`SavedSession`), and continuation logger (`WorkSegmentLog`).

## Key Files
- `spikes/leetcode/extension/manifest.json`, `spikes/leetcode/tools/prepare-extension.mjs`, `spikes/leetcode/tools/generate-icons.mjs`, `spikes/leetcode/tools/package-extension.mjs` — MV3 manifest (`v0.5.3`, `16`/`32`/`48`/`128` PNG icons, pinned dev RSA public key), origin/client sync script, and dual Chrome Web Store (`key`-stripped) + sideload (`key`-preserved) zip packager (`npm run leetcode:extension:pack`).
- `spikes/leetcode/extension/background.mjs`, `spikes/leetcode/extension/bridge.mjs` — External message router, origin/incognito guard (`checkSender`), serialized queue, auth popup lifecycle, and idempotent `chrome.storage.local` judge journal.
- `spikes/leetcode/extension/browser-session.mjs`, `spikes/leetcode/extension/judge-headers.mjs` — Credentialed `fetch` wrappers (`BrowserSession`, `AocBrowserSession`), CSRF/cookie checks, 8 KB rejection classifier, and scoped `declarativeNetRequest` `Origin`/`Referer` rules.
- `spikes/leetcode/client.mjs`, `spikes/leetcode/aoc-client.mjs` (+ `extension/` copies) — Canonical `LeetCodeClient` GraphQL/judge client and `AocClient` HTML parser/submitter.
- `lib/browser.ts`, `lib/leetcode-bridge.ts`, `lib/connection-alerts.ts` — `bridge()`, `mergeJob()`, `probeLeetCodeBridge()`, `watchLeetCodeLogin()`, sessionStorage caching, and connection alert/blocker logic.
- `lib/leetcode-support.ts` — Commented/canonical Java & C++ helper extraction (`extractJavaSupportTypes`, `extractCppSupportTypes`), `wrapJavaForLsp`/`wrapCppForLsp`, and `analyzeLeetCodeSupport`.
- `lib/catalog-sync.ts`, `app/api/catalog-sync/route.ts`, `app/api/library/route.ts`, `lib/history-seed.ts` — Catalog pagination sync, library JSON export/backup/preview endpoints, and imported coaching notes.
- `components/problem-catalog.tsx`, `components/problem-description.tsx`, `components/practice-library.tsx` — Problem browser, description sanitizer, and saved session library/replay UI.

## Dependencies
- **Internal**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]], [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/storage-and-profiles|Storage and Profiles]]
- **Decisions**: [[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]]
- **Interfaces**: [[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]
- **References**: [[references/imported/spikes-leetcode-README|spikes/leetcode README]], [[references/imported/IMPLEMENTATION|IMPLEMENTATION.md]]
- **External**: `dompurify`, `zod`, `idb`, `@mantine/core`, `lucide-react`, Chrome MV3 APIs (`chrome.runtime`, `chrome.cookies`, `chrome.declarativeNetRequest`, `chrome.storage.local`, `chrome.windows`, `chrome.tabs`)

## API Surface
- **Extension RPC (`protocol: 1` via `lib/browser.ts` `bridge(op, args)`)**: `ping`, `diagnostics`, `judgeDiagnostics`, `openAuthWindow`, `closeAuthWindow`, `status`, `list`, `problem`, `start`, `job`, `verify`, `recent`, `aocStatus`, `aocCalendar`, `aocDay`, `aocInput`, `aocSubmit`.
- **HTTP Routes**:
  - `GET/POST /api/catalog-sync` — Read sync progress or ingest/error/reset LeetCode problem catalog pages.
  - `GET/POST /api/library` — Download profile library JSON (`?kind=export`), read staged Pages preview (`?kind=preview`), check latest backup, or trigger `manualBackup()`.
- **Support & Alert Helpers**: `probeLeetCodeBridge`, `watchLeetCodeLogin`, `getStartProblemBlocker`, `getConnectionAlert`, `getConnectionPendingStatus`, `extractJavaSupportTypes`, `extractCppSupportTypes`, `wrapJavaForLsp`, `wrapCppForLsp`, `analyzeLeetCodeSupport`.

## Notes
- **Guided installation**: The bridge opens Extension options on first install and requests access per site. The checked-in manifest defines identity, version and optional permissions. See [[guides/setup|Setup]].
- **Security & Cookie Boundary**: The extension never reads `LEETCODE_SESSION` or AoC `session` cookie values (`cookies.onChanged` inspects only cookie name, domain, and removal state); Chromium attaches cookies automatically via `credentials: 'include'`, and `BrowserSession` inspects only `csrftoken` for `x-csrftoken` POST headers.
- **No Auto-Retry on Judge Writes**: `Bridge.start()` writes `state: 'sending'` to `chrome.storage.local` before `POST`ing to LeetCode and transitions interrupted writes to `state: 'unknown'` rather than replaying submissions automatically.
- **Multi-ID Extension Resolution**: `lib/browser.ts` checks configured Chrome Web Store IDs (`NEXT_PUBLIC_C2C_EXTENSION_ID`, comma/whitespace separated) and falls back to `DEV_EXTENSION_ID = "lodbloofininlhaelhppdkahkfiglmbm"` (derived from the RSA public key in `spikes/leetcode/extension/manifest.json`), caching the active extension ID for both `bridge()` and `ExtensionAcpClient`.
- **Extension options**: `setup.html` / `setup.mjs` splits optional permissions into `Connected sites` (`LeetCode`, `Advent of Code`, `Systems Check`) and `Local AI & agents` (`Local Ollama` and `nativeMessaging`), with tab hints from `background.mjs`.
- **ACP companion IDs**: `tools/setup-acp-companion.mjs` authorizes both the local dev key ID and Chrome Web Store ID (`bpehaigffkgdmnfojkmpfbkcpgdgbicc`) by default when registering `com.cue2code.acp`.
- **Playwright E2E suite**: `npm run test:e2e` (`playwright.config.ts` and `.github/workflows/e2e.yml`) verifies the Chromium and Firefox extension packages (`setup.html`, message relays, Ollama loopback proxying, Native Messaging ACP host) plus core app flows across both browsers.
- **Origin Guard**: `Bridge.checkSender` accepts top-level, non-incognito tabs at `http://127.0.0.1:4318`, `http://localhost:4318`, and `https://cue2code.com` (plus any `--origin https://...` configured via `prepare-extension.mjs` or `package-extension.mjs`).

The library waits for the bridge probe before requesting problems. When the extension is undetected, its setup action opens Settings → Connections.
