---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/assessment-and-recording]]"
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/advent-of-code-workbench]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Persistent Workspace Path Routing"
summary: "Route all pages through Next.js App Router (app/page.tsx + catch-all app/[...slug]/page.tsx) backed by a canonical AppRoute contract (lib/routes.ts), while driving in-app navigation via the browser History API (pushState / replaceState / popstate) so <Workspace /> stays continuously mounted."
---

# Decision: Chose Persistent Workspace Path Routing

> [!abstract] At a glance
> App Router pages validate incoming paths via `parseAppRoute` and always mount the same `<Workspace />` client tree, while in-app links update URLs via `history.pushState` and `popstate`. Keeping that tree mounted prevents resetting active recording locks, timers, and warmed browser WASM runtimes.

## Status
**Accepted**

## Context
Cue2Code spans eight top-level workspaces (`today`, `catalog`, `aoc`, `history`/`progress`, `agents`, `evals`, `settings`, `attempt`), deep-linkable sub-tabs and IDs (such as `/agents/workflows/{traceId}`, `/agents/reports/{flagId}`, `/evals/runs/{runId}/traces/{traceId}`, `/aoc/day/{1..25}`, and `/attempt/{attemptId}`), and heavy stateful client services:
- **Live browser toolchains**: Monaco editor instances, the CheerpJ browser JVM (`javacs`) worker, and local `clangd` LSP connections take seconds to warm up and should not be torn down on in-app navigation.
- **Assessment lifecycle & locking**: `Workspace` owns single-tab `navigator.locks` attempt ownership (`"duo-attempt-" + id`), `Recorder` IndexedDB event buffers with 800ms flush intervals, active/paused assessment timers, bridge/agent polling, and `AbortController` handles for in-flight AI runs.
- **Shareable, bookmarkable, SSR-validated URLs**: Deep links from agent traces (`traceRouteHref`), problem reports (`reportRouteHref`), eval runs, and browser tabs/middle-clicks need clean REST-style paths with 404 validation on invalid routes, while preserving backward compatibility with earlier query-string URLs (`?view=evals&run=...&trace=...`, `?attempt=...`, `?flag=...`, `?trace=...`).

## Decision
Route all pages through **Next.js App Router (`app/page.tsx` + catch-all `app/[...slug]/page.tsx`) backed by a canonical `AppRoute` contract (`lib/routes.ts`), while driving in-app navigation via the browser History API (`pushState` / `replaceState` / `popstate`) so `<Workspace />` stays continuously mounted**:

- **Server-side entry & validation**: Both `app/page.tsx` and `app/[...slug]/page.tsx` reconstruct `pathname`, validate it via `parseAppRoute(pathname)` (calling `notFound()` on `null`), and render the exact same provider tree (`ToastProvider` → `ReportProblemProvider` → `AiFeedbackProvider` → `<Workspace initialPath={pathname} />`).
- **Canonical URL contract (`lib/routes.ts`)**: `AppRoute` defines discriminated routes for `/`, `/catalog`, `/aoc[/day/{1..25}]`, `/progress[/{tab}]`, `/agents[/{tab}[/{id}]]`, `/evals[/docs|/runs/{runId}[/matrix|/traces[/{traceId}]]]`, `/settings[/{page}]`, and `/attempt/{attemptId}`. `formatAppRoute()` canonicalizes default tabs to parent paths, and `parseLegacyQueryRoute()` upgrades legacy `?view=...` / `?attempt=...` / `?flag=...` / `?trace=...` query links via `replaceState` on initial load.
- **Persistent client navigation (`components/workspace.tsx`)**: Sidebar items render standard `href`s so modifier/middle-clicks open new tabs natively, while plain left-clicks call `handleSidebarLinkClick` → `navigate()`, which pauses any active attempt, updates `window.history.pushState` via `syncBrowserUrl(targetRoute, "push")`, preserves per-section active sub-tabs (`settingsPage`, `progressTab`, `agentsTab`), and synchronizes browser back/forward navigation through a `popstate` listener.

```mermaid
flowchart LR
    URL["GET / or /...slug"] --> PARSE["parseAppRoute(pathname)"]
    PARSE -->|null| NF["next/navigation notFound()"]
    PARSE -->|AppRoute| MOUNT["Mount persistent Workspace(initialPath)"]
    MOUNT -->|left click| NAV["navigate() + history.pushState"]
    MOUNT -->|back / forward| POP["popstate -> parseAppRoute()"]
    MOUNT -->|legacy ?view=...| LEG["parseLegacyQueryRoute() + replaceState"]
    NAV --> MOUNT
    POP --> MOUNT
    class MOUNT internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Separate Next.js App Router "page.tsx" per view with `<Link>` / `router.push` | Idiomatic file-based code splitting and route segments | Navigating between routes unmounts `<Workspace />` or forces global React context hoisting for `Recorder`, Web Locks, `AgentRuntime` polling, Java/C++ LSP workers, and active attempt pause hooks | Unmounting or fragmenting attempt/LSP/lock ownership across route segments risks breaking active recording invariants and forces cold JVM/LSP restarts |
| Query-parameter routing (`/?view=evals&run=...&trace=...`) on a single `app/page.tsx` | Single route file; no catch-all slug parsing | Cluttered URLs, poor semantic deep-linking for `/attempt/{id}` and `/aoc/day/{n}`, and awkward tab/sub-view normalization | Cue2Code migrated away from query-parameter routes (retaining `parseLegacyQueryRoute()` only as a one-way upgrade shim) |
| Hash routing (`/#/agents/workflows/...`) | Zero server route handling needed | Invisible to SSR/HTTP requests, breaks server-side `404` (`notFound()`) validation on malformed paths, and feels non-native for Next.js deep links | Real path segments validated at SSR via `app/[...slug]/page.tsx` give clean URLs and proper 404 responses |

## Consequences
- **Zero-unmount continuity**: Switching between `/catalog`, `/progress`, `/agents`, `/evals`, and `/attempt/{id}` keeps `Workspace`, `ToastDeck`, `ReportProblemProvider`, `AiFeedbackProvider`, and background state alive while cleanly pausing active assessments when leaving `"attempt"`.
- **Single source of truth for URLs**: Adding a new route or sub-tab requires updating `AppRoute`, `parseAppRoute()`, and `formatAppRoute()` in `lib/routes.ts` so SSR (`app/[...slug]/page.tsx`), sidebar links, `popstate`, and cross-feature href helpers (`traceRouteHref`, `reportRouteHref`, `attemptRouteHref`) stay in sync.
- **Explicit profile-switch reset**: Because `Workspace` stays mounted across routes, `teardownSessionForProfileChange()` must explicitly stop in-flight agent calls, flush/pause `Recorder`, release Web Locks, reset sub-view state to `"today"`, and reset the browser path to `/`.

## Related Documentation
- [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]
- [[interfaces/workspace-route-contract|Workspace Route Contract]]
- [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]]
- [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]
