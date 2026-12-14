---
type: concept
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/assessment-and-recording]]"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Canonical Path Routing Without Unmount"
summary: "Cue2Code pairs clean, deep-linkable Next.js App Router URLs (/, /today, /catalog, /aoc/day/{1..25}, /progress/{tab}, /agents/{tab}/{id}, /evals/..., /settings/{page}, /attempt/{attemptId}) with a persistent client shell (Workspace in components/workspace.tsx) that never unmounts on in-app navigation."
---

# Canonical Path Routing Without Unmount

> [!abstract] At a glance
> App Router routes resolve onto one mounted `Workspace` shell so switching practice views, sessions, or tabs updates the browser URL via `window.history` without resetting editors, timers, or WebSocket state. Only top-level destinations live in URL paths; local level-3 switches remain component state.

## What it is
Cue2Code pairs clean, deep-linkable Next.js App Router URLs (`/`, `/today`, `/catalog`, `/aoc/day/{1..25}`, `/progress/{tab}`, `/agents/{tab}/{id}`, `/evals/...`, `/settings/{page}`, `/attempt/{attemptId}`) with a **persistent client shell** (`Workspace` in `components/workspace.tsx`) that never unmounts on in-app navigation. Both `app/page.tsx` and the catch-all `app/[...slug]/page.tsx` validate incoming paths via `parseAppRoute(pathname)` (`lib/routes.ts`)—returning `404` (`notFound()`) on invalid routes—and mount the exact same `<ToastProvider>` -> `<ReportProblemProvider>` -> `<AiFeedbackProvider>` -> `<Workspace initialPath={...} />` tree.

Once mounted, plain left-click navigation uses `handleSidebarLinkClick` + `navigate(...)` + `window.history.pushState` (via `syncBrowserUrl`) and `popstate` listeners instead of Next.js `<Link>` page transitions, while `parseLegacyQueryRoute(window.location.search)` upgrades legacy query-string deep links (`?view=evals&run=...`, `?attempt=...`, `?flag=...`, `?trace=...`) via `replaceState`. Keeping `Workspace` mounted preserves active Web Locks, IndexedDB `Recorder` buffers, live countdown timers, in-flight agent `AbortController`s, bridge/runtime pollers, and CheerpJ JVM / `clangd` warm state—while explicitly auto-pausing active timed attempts when navigating away.

## Where it appears

```mermaid
graph LR
    CON[canonical-path-routing-without-unmount] --> WS[workspace-shell-and-routing]
    CON --> AOC[advent-of-code-workbench]
    CON --> DIAG[diagnostics-feedback-and-reports]
    CON --> EVAL[agent-eval-suite]
    CON --> AS[assessment-and-recording]
    CON --> DEC[chose-persistent-workspace-path-routing]
    CON --> INT[workspace-route-contract]
    WS --> ARP[app-router-and-paths]
    WS --> WC[workspace-controller]
    AOC --> AUI[aoc-workbench-ui]
    DIAG --> HUB[agents-hub-and-diagnostics-ui]
    EVAL --> EVUI[evals-dashboard-and-trace-viewer]
    AS --> TL[timeline-markers-and-replay]
    class CON,WS,AOC,DIAG,EVAL,AS,DEC,INT,ARP,WC,AUI,HUB,EVUI,TL internal-link;
```

- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]] (`app/page.tsx`, `app/[...slug]/page.tsx`, `lib/routes.ts`) defines the `AppRoute` discriminated union, `parseAppRoute`, `formatAppRoute`, `parseLegacyQueryRoute`, and deep-link builders (`traceRouteHref`, `reportRouteHref`, `attemptRouteHref`). [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]] (`components/workspace.tsx`) synchronizes `window.history.pushState` / `popstate`, preserves last-used sub-tabs (`progressTab`, `agentsTab`, `settingsPage`), restores active/recent attempts from `openAttemptKey(mode, profileId)` on `/`, and resets routing state to `/` on profile switch (`teardownSessionForProfileChange()`).
- [[features/assessment-and-recording|Assessment and Recording]] — Leaving `/attempt/{attemptId}` via `navigate()` explicitly triggers `changePause("pause", ...)` so active assessment clocks do not keep ticking off-screen while preserving `Recorder` (`lib/browser.ts`) and `navigator.locks` (`"duo-attempt-" + id`) ownership; [[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]] (`components/timeline-markers.tsx`) and `ResearchSources` link directly to `/settings/reports/{flagId}` and `/agents/workflows/{traceId}`.
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]] (`components/aoc-view.tsx`, `components/aoc-workbench.tsx`) synchronizes `/aoc` vs. `/aoc/day/{1..25}` via `activeDayNumber` and `onActiveDayChange` without tearing down the parent `Workspace` bridge/runtime polling loops, emitting `session-leave` (`"navigate-back"`, `"switch-day"`) telemetry on day transitions.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — [[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]] (`components/agents-hub.tsx`) maps `/agents`, `/agents/workflows[/{traceId}]`, `/agents/usage`, and `/agents/feedback` cleanly onto `AgentsTabId`, while `ReportProblemProvider` persists across route changes so users can capture visual bug reports anywhere and review them under Settings → Reports.
- [[features/agent-eval-suite|Agent Eval Suite]] — [[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]] (`components/evals-view.tsx`) drives `/evals`, `/evals/docs`, `/evals/runs/{runId}`, `/evals/runs/{runId}/matrix`, and `/evals/runs/{runId}/traces[/{traceId}]` via `onRouteChange` (`syncEvalsRoute`), enabling shareable deep links straight into paired comparisons and SQLite trace stories.

## Key decisions & contracts
- [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]] — Why Cue2Code pairs catch-all App Router SSR validation with client `history.pushState` inside a single persistent `<Workspace />` instead of multi-page Next.js route segments that unmount runtime state.
- [[interfaces/workspace-route-contract|Workspace Route Contract]] — Defines the canonical `AppRoute` URL schema, normalization rules, and legacy query-string migration table.
