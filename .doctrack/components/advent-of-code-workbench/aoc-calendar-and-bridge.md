---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - lib/aoc-public.ts
  - lib/aoc-bridge.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]]"
  - "[[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]"
depends_on:
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
related:
  - "[[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]]"
  - "[[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]"
aliases:
  - "AoC Calendar and Bridge"
summary: "Combines throttled server-side fetching of public Advent of Code 2026 pages (lib/aoc-public.ts) with Chrome extension bridge probing and login polling (lib/aoc-bridge.ts) so personal inputs and submissions stay in the browser session."
---

# AoC Calendar and Bridge

> [!abstract] At a glance
> Combines throttled public Advent of Code page scraping (`lib/aoc-public.ts`) with Chrome extension bridge probing and login polling (`lib/aoc-bridge.ts`). Read this note when changing request pacing (`MIN_REQUEST_INTERVAL_MS`), minimum extension versions (`AOC_MIN_BRIDGE_VERSION`), or sign-in state handling.

## Responsibility
Handles unauthenticated, throttled fetching of public Advent of Code 2026 calendar and puzzle pages on the server (`lib/aoc-public.ts`) and browser-side Chrome extension bridge probing, state classification, and OAuth login popup polling (`lib/aoc-bridge.ts`) so personal puzzle inputs, Part 2 statements, stars, and answer submissions run via the user's browser session without storing AoC cookies on the Next.js server.

## Architecture & Key Symbols

### `lib/aoc-public.ts` — Polite Public AoC Scraper
- **Throttling & Compliance**:
  - `AOC_USER_AGENT`: `"github.com/Imminent-Latency/duoleetcode (Cue2Code local AoC 2026 reader)"` (Advent of Code automation guideline compliance).
  - `MIN_REQUEST_INTERVAL_MS = 2000`, `REQUEST_TIMEOUT_MS = 15000`, shared across requests via `globalThis.duoAocPublicLastRequestAt`.
  - `politeFetchText(url)`: Waits out the 2s interval if needed, fetches with `cache: "no-store"` and `AbortSignal.timeout(15000)`, and maps HTTP `404` -> `"not unlocked yet"` and `429` -> rate-limit error.
- **Exports**:
  - `fetchPublicAocCalendar()`: Fetches `https://adventofcode.com/${AOC_YEAR}` and parses via `parseAocCalendar` from `spikes/leetcode/aoc-client.mjs`.
  - `fetchPublicAocDay(day)`: Validates `day` (`1..25`), fetches `https://adventofcode.com/${AOC_YEAR}/day/${day}`, and returns `PublicAocDayPayload` (`title`, `part1Html`, `part2Html?`, `stars`, `solvedAnswers`, `examples`, `isSignedIn`, `fetchedAt`) parsed by `parseAocDay`.

### `lib/aoc-bridge.ts` — Browser Extension Bridge Probe & Login Watcher
- **Constants & State Types**:
  - `AOC_MIN_BRIDGE_VERSION = "0.1.10"`, `AOC_LOGIN_URL = "https://adventofcode.com/2026/auth/login"`.
  - `AocBridgeStateKind`: `"checking" | "ready" | "signed-out" | "extension-missing" | "extension-outdated" | "unsupported-browser" | "untrusted-origin" | "permissions-missing" | "rate-limited" | "network-error"`.
  - `AocConnection`: Structured status payload (`kind`, `bridgeReachable`, `isSignedIn`, `username?`, `stars?`, `version?`, `hasSessionCookie?`, `label`, `detail`, `actionLabel`, `externalUrl?`, `checkedAt`).
  - `initialAocConnection(now?)`: Returns `"checking"` placeholder state.
- **Bridge Probing (`probeAocBridge(send = bridge, now?)`)**:
  1. Sends `"ping"` via `bridge` (`lib/browser.ts`) and classifies transport failures (`classifyBridgeTransportFailure` handles unsupported browser, `UNTRUSTED_CALLER`, missing extension).
  2. Enforces `isBridgeVersionAtLeast(meta?.version, AOC_MIN_BRIDGE_VERSION)` (`extension-outdated` if lower).
  3. Checks `meta?.aocPermission !== false` (`permissions-missing` if site access to `https://adventofcode.com/*` is disabled).
  4. Sends `"aocStatus"` and maps signed-in user/stars (`"ready"`), `RATE_LIMITED`/`429` (`"rate-limited"`), `SIGNED_OUT` (`"signed-out"` with `loginUrl`), or `"network-error"`. The ready label writes the star count in words ("Signed in as name · 6 stars", "1 star"); `tests/aoc-parser.test.ts` matches it.
- **Login Watcher (`watchAocLogin`)**:
  - Polls `check()` starting after `firstDelayMs = 1800`, then every `intervalMs = 2500` up to `maxDurationMs = 180_000` (or until `shouldStop()` returns true).
  - Automatically closes the opened `PopupHandle` (guarded against COOP cross-origin errors) when `next.kind === "ready"` and returns a `stop()` cleanup function.

## Internal Logic

```mermaid
flowchart TD
    UI[AoC Workbench UI] --> PROBE[probeAocBridge]
    PROBE -->|ping| EXT[Cue2Code Local Bridge Extension]
    EXT -->|version check| VER{v0.1.10+ and permission?}
    VER -->|No| OUT[extension-outdated or permissions-missing]
    VER -->|Yes| STAT[bridge aocStatus]
    STAT -->|isSignedIn| READY[ready: user + stars]
    STAT -->|No cookie| SO[signed-out + watchAocLogin]
    API[AoC API Routes] --> PUB[politeFetchText 2s throttle]
    PUB --> AOC[adventofcode.com HTML]
    AOC --> PARSE[parseAocCalendar and parseAocDay]
```

## Relationships
- **Used by**: [[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]] (`app/api/aoc/route.ts`, `app/api/aoc/day/[day]/route.ts`), [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]] (`components/aoc-view.tsx`, `components/aoc-workbench.tsx`)
- **Depends on**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`lib/browser.ts`, `lib/leetcode-bridge.ts`, `spikes/leetcode/aoc-client.mjs`)

`canOpenAoc` admits signed-in and signed-out probes. Other probe outcomes show setup or retry on the requested route. The calendar and day workbench fetch public content through the bridge.
