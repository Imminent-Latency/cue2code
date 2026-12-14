---
type: interface
implementors:
  - lib/routes.ts
  - app/[...slug]/page.tsx
  - app/page.tsx
  - components/workspace.tsx
consumers:
  - features/workspace-shell-and-routing
  - features/advent-of-code-workbench
  - features/diagnostics-feedback-and-reports
  - features/agent-eval-suite
  - features/ratings-memory-and-prescription
  - features/assessment-and-recording
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/interface
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Interface: Workspace Route Contract"
summary: "Defines the bidirectional mapping between canonical URL pathnames (AppRoute), Next.js App Router server entrypoints (app/page.tsx, app/[...slug]/page.tsx), legacy query-parameter redirects, and client-side History API synchronization inside Workspace without unmounting the persistent IDE shell."
---

# Interface: Workspace Route Contract

> [!abstract] At a glance
> `parseAppRoute` and `formatAppRoute` translate between typed `AppRoute` states and canonical URL pathnames while redirecting legacy query parameters via `replaceState`. `Workspace` synchronizes navigation over browser history without unmounting active IDE panes or sessions.

Defines the bidirectional mapping between canonical URL pathnames (`AppRoute`), Next.js App Router server entrypoints (`app/page.tsx`, `app/[...slug]/page.tsx`), legacy query-parameter redirects, and client-side History API synchronization inside `Workspace` without unmounting the persistent IDE shell. See [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]] and [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]].

## Contract

```mermaid
flowchart TD
    REQ[app/page.tsx or app/slug/page.tsx] -->|parseAppRoute| VALID{Valid AppRoute?}
    VALID -->|no| NF[Next notFound 404]
    VALID -->|yes| WS[Workspace initialPath]
    WS -->|on mount| LEG{parseLegacyQueryRoute?}
    LEG -->|yes| REP1[syncBrowserUrl replace canonical]
    LEG -->|no| CUR{parseAppRoute pathname}
    CUR -->|today + localStorage| RESTORE[Reopen last attempt]
    CUR -->|deep link| APPLY[applyParsedRouteState / open]
    WS -->|navigate / popstate| HIST[pushState / replaceState without unmount]
    class WS internal-link;
```

### 1. Discriminated Union & Tab Types (`lib/routes.ts`)

```ts
export type PuzzleCollectionId = "aoc" | "systemscheck";
export type ProgressTabId = "overview" | "skills" | "sessions" | "evidence" | "earlier";
export type AgentsTabId = "agents" | "workflows" | "usage" | "feedback";
export type SettingsPageId = "account" | "profiles" | "ai" | "ide" | "connections" | "data" | "reports" | "library";
export type EvalsTabId = "catalog" | "overview" | "matrix" | "traces" | "docs";

export type AppRoute =
  | { view: "today" }
  | { view: "puzzles"; collection: PuzzleCollectionId; item?: number }
  | { view: "history"; tab: ProgressTabId }
  | { view: "agents"; tab: AgentsTabId; traceId?: string }
  | { view: "evals"; tab: EvalsTabId; runId?: string; traceId?: string }
  | { view: "settings"; page: SettingsPageId; flagId?: string }
  | { view: "extension" }
  | { view: "attempt"; attemptId: string };
```

### 2. Canonical Path Mapping (`parseAppRoute` & `formatAppRoute`)

| `AppRoute` | Canonical Path (`formatAppRoute`) | Accepted Aliases (`parseAppRoute`) |
|---|---|---|
| `{ view: "today" }` | `/` | `/`, `/today` |
| `{ view: "puzzles", collection: "aoc" }` | `/puzzles/aoc` | `/puzzles`, `/puzzles/aoc`, `/aoc` |
| `{ view: "puzzles", collection: "aoc", item }` | `/puzzles/aoc/day/{item}` | `/puzzles/aoc/day/{1..25}`, `/aoc/day/{1..25}` |
| `{ view: "puzzles", collection: "systemscheck" }` | `/puzzles/systemscheck` | `/puzzles/systemscheck` |
| `{ view: "puzzles", collection: "systemscheck", item }` | `/puzzles/systemscheck/mission/{item}` | `/puzzles/systemscheck/mission/{1..999}` |
| `{ view: "history", tab }` | `/progress` (when `"overview"`), `/progress/{tab}` | `/progress`, `/progress/{overview\|skills\|sessions\|evidence\|earlier}` |
| `{ view: "agents", tab: "agents" }` | `/agents` | `/agents` |
| `{ view: "agents", tab: "workflows", traceId? }` | `/agents/workflows`, `/agents/workflows/{traceId}` | `/agents/workflows`, `/agents/workflows/{traceId}` |
| `{ view: "agents", tab: "usage" }` | `/agents/usage` | `/agents/usage` |
| `{ view: "agents", tab: "feedback" }` | `/agents/feedback` | `/agents/feedback` |
| `{ view: "evals", tab: "catalog" }` | `/evals` | `/evals`, `/evals/catalog` |
| `{ view: "evals", tab: "docs" }` | `/evals/docs` | `/evals/docs` |
| `{ view: "evals", tab: "overview", runId }` | `/evals/runs/{runId}` (falls back to `/evals` without `runId`) | `/evals/runs/{runId}` |
| `{ view: "evals", tab: "matrix", runId }` | `/evals/runs/{runId}/matrix` | `/evals/runs/{runId}/matrix` |
| `{ view: "evals", tab: "traces", runId, traceId? }` | `/evals/runs/{runId}/traces`, `/evals/runs/{runId}/traces/{traceId}` | `/evals/runs/{runId}/traces`, `/evals/runs/{runId}/traces/{traceId}` |
| `{ view: "settings", page }` | `/settings/{page}` | Profiles also accepts `/settings` and `/settings/general`. Problem library at `/settings/library` also accepts `/catalog`. Account requires an account panel. |
| `{ view: "settings", page: "reports", flagId? }` | `/settings/reports[/{flagId}]` | `/settings/reports[/{flagId}]`, `/agents/reports[/{flagId}]`, `/agents/flags[/{flagId}]` |
| `{ view: "extension" }` | `/extension` | `/extension` |
| `{ view: "attempt", attemptId }` | `/attempt/{attemptId}` | `/attempt/{attemptId}` |

- **Deep-link helpers**:
  - `traceRouteHref(traceId)` -> `/agents/workflows/${encodeURIComponent(traceId)}`
  - `reportRouteHref(flagId)` -> `/settings/reports/${encodeURIComponent(flagId)}`
  - `attemptRouteHref(attemptId)` -> `/attempt/${encodeURIComponent(attemptId)}`

### 3. Legacy Query Parameter Translation (`parseLegacyQueryRoute`)

| Query Params | Mapped `AppRoute` |
|---|---|
| `?view=evals&run={run}&trace={trace}` | `{ view: "evals", tab: "traces", runId: run, traceId: trace }` |
| `?view=evals&run={run}` | `{ view: "evals", tab: "overview", runId: run }` |
| `?view=evals` | `{ view: "evals", tab: "catalog" }` |
| `?attempt={attemptId}` | `{ view: "attempt", attemptId }` |
| `?flag={flagId}` | `{ view: "settings", page: "reports", flagId }` |
| `?trace={traceId}` | `{ view: "agents", tab: "workflows", traceId }` |

### 4. Server & Client Synchronization (`app/[...slug]/page.tsx`, `components/workspace.tsx`)

- **Server catch-all (`app/[...slug]/page.tsx`)**: Reconstructs `pathname = "/" + slug.map(encodeURIComponent).join("/")`, checks `parseAppRoute(pathname)` (calling Next's `notFound()` if `null`), and renders `<Workspace initialPath={pathname} />` wrapped in `ToastProvider`, `ReportProblemProvider`, and `AiFeedbackProvider`.
- **Client URL sync (`syncBrowserUrl(route, mode = "push")`)**: Compares `${window.location.pathname}${window.location.search}` to `formatAppRoute(route)` and invokes `window.history.pushState` or `replaceState` only when different.
- **Popstate & view transitions (`components/workspace.tsx`)**:
  - Leaving `"attempt"` via `navigate()` or `popstate` auto-pauses active recording (`changePause("pause")`) and clears the profile-scoped `openAttemptKey` in `localStorage`.
  - `navigate(next, sub?)` preserves the last sub-tab per section when `sub` is omitted and clears `aocDay` whenever leaving `"aoc"`.
  - If an `"attempt"` deep link references an attempt ID not present in the active profile/mode's `data.attempts`, `Workspace` falls back via `syncBrowserUrl({ view: "today" }, "replace")`.

## Implementors
- [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]] (`lib/routes.ts`, `app/[...slug]/page.tsx`, `app/page.tsx`) — Implements `parseAppRoute()`, `formatAppRoute()`, `parseLegacyQueryRoute()`, href builders, and server-side `notFound()` validation.
- [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]] (`components/workspace.tsx`) — Implements `initialPath` hydration, `syncBrowserUrl()`, `navigate()`, `open()`, `popstate` handling, and `localStorage` attempt restoration.

## Consumers
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — Primary navigation sidebar, settings tabs, persistent shell rendering, and the full-screen extension setup at `/extension` ([[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]).
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — `/aoc` and `/aoc/day/{1..25}` day selection.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — `/agents/...` tabs, `traceRouteHref()`, and `reportRouteHref()` deep links from problem reports and workflow traces.
- [[features/agent-eval-suite|Agent Eval Suite]] — `/evals/...` catalog, docs, run overview, matrix, and trace routes.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — `/progress/...` sub-tabs.
- [[features/assessment-and-recording|Assessment and Recording]] — `/attempt/{attemptId}` session recovery and `attemptRouteHref()`.

## Validation rules
1. **Strict segment decoding**: `parseAppRoute` strips `?query` and `#hash` first and runs `decodeURIComponent` on every non-empty segment; malformed URI encoding or empty decoded segments return `null` (triggering `notFound()` in `app/[...slug]/page.tsx`).
2. **Exact segment & enum bounds**:
   - `puzzles` collection `"aoc"` day segment must match `/^\d+$/` with `1 <= day <= 25`; collection `"systemscheck"` mission segment must match `/^\d+$/` with `1 <= mission <= 999`.
   - `progress` tabs must belong to `PROGRESS_TABS`; `settings` pages must belong to `SETTINGS_PAGES`.
   - `extension` takes no further segment: `/extension/anything` returns `null`.
   - `evals` sub-routes `overview`, `matrix`, and `traces` require a non-empty `runId` segment; `formatAppRoute` degrades missing `runId` back to `"/evals"`.
   - `attemptId`, `traceId`, and `flagId` are URI-encoded via `encodeURIComponent` when formatted into paths.
3. **Startup precedence**: On mount, `parseLegacyQueryRoute(window.location.search)` takes precedence over `window.location.pathname` and immediately normalizes the browser URL via `replaceState`; `localStorage` `openAttemptKey` auto-restore runs only when the resolved route is `{ view: "today" }`.
