---
feature: workspace-shell-and-routing
type: component
files:
  - app/layout.tsx
  - app/icon.svg
  - app/page.tsx
  - app/[...slug]/page.tsx
  - app/not-found.tsx
  - lib/routes.ts
  - lib/timecode.ts
  - components/app-provider.tsx
  - app/mantine.css
  - app/globals.css
last_updated: 2026-12-10
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# App Router and Paths

## Responsibility
Provides the Next.js App Router entry points, forced-dark Mantine v8 theme configuration, global design tokens/stylesheets, and bidirectional canonical URL path parsing/formatting (`AppRoute`) so every deep link resolves into the persistent client workspace shell.

## Architecture & Key Symbols

### `app/layout.tsx`
- **`metadata`**: Sets page title `"Cue2Code · A little better, every session"` and description.
- **`RootLayout`**: Imports `@mantine/core/styles.css`, `./globals.css`, and `./mantine.css`. Sets `mantineHtmlProps` and `style={{ colorScheme: "dark" }}` on `<html>`, renders `<ColorSchemeScript forceColorScheme="dark" />` in `<head>`, and wraps `{children}` in `<AppProvider>`.

### `app/icon.svg`
The favicon, found by the App Router `icon` file convention (Next adds `<link rel="icon" href="/icon.svg?…" sizes="any" type="image/svg+xml">` to every page; no metadata entry is needed). It is the "c squared" logo mark on a flat `#222526` tile, with literal colours because a favicon cannot read CSS variables. The outlines are the ones in `components/brand-mark.tsx`; change both together. See [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]].

### `app/page.tsx` & `app/[...slug]/page.tsx`
- **`app/page.tsx` (`Page`)**: Server entry for `/` that composes `<ToastProvider>`, `<ReportProblemProvider>`, `<AiFeedbackProvider>`, and `<Workspace initialPath="/" />`.
- **`app/[...slug]/page.tsx` (`RoutePage`)**: Catch-all server route (`params: Promise<{ slug: string[] }>`). Reconstructs `pathname = "/" + slug.map((s) => encodeURIComponent(s)).join("/")` (re-encoding each segment for `parseAppRoute` validation), calls `notFound()` when `parseAppRoute(pathname)` returns `null`, and otherwise mounts the identical provider stack with `<Workspace initialPath={pathname} />`.
- Both pages render the same `Workspace` tree so deep links hit SSR validation without duplicating page shells.
- **`app/not-found.tsx` (`NotFound`)**: Renders for `notFound()` inside the root layout: a dark `.not-found-page` with the shared `EmptyState` ("Page not found") and a "Go to Today" link to `/`. Next's default 404 follows the OS colour scheme and rendered white.

### `lib/routes.ts`
Defines the canonical URL contract (`AppRoute`) shared across Next.js routing, client `window.history` synchronization, and cross-feature deep links:
- **Tab/Page Union Types**:
  - `ProgressTabId`: `"overview" | "skills" | "sessions" | "evidence" | "earlier"`
  - `AgentsTabId`: `"agents" | "workflows" | "usage" | "flags" | "feedback"`
  - `SettingsPageId`: `"general" | "connections" | "data"`
  - `EvalsTabId`: `"catalog" | "overview" | "matrix" | "traces" | "docs"`
- **`AppRoute` Discriminated Union**:
  - `{ view: "today" }` → `/` (also accepts `/today`)
  - `{ view: "catalog" }` → `/catalog`
  - `{ view: "aoc"; day?: number }` → `/aoc` or `/aoc/day/{1..25}`
  - `{ view: "history"; tab: ProgressTabId }` → `/progress` (`overview`) or `/progress/{tab}`
  - `{ view: "agents"; tab: AgentsTabId; traceId?: string; flagId?: string }` → `/agents`, `/agents/workflows[/{traceId}]`, `/agents/usage`, `/agents/reports[/{flagId}]` (also parses legacy `/agents/flags`), `/agents/feedback`
  - `{ view: "evals"; tab: EvalsTabId; runId?: string; traceId?: string }` → `/evals` (`catalog`), `/evals/docs`, `/evals/runs/{runId}`, `/evals/runs/{runId}/matrix`, `/evals/runs/{runId}/traces[/{traceId}]`
  - `{ view: "settings"; page: SettingsPageId }` → `/settings` (`general`) or `/settings/{page}`
  - `{ view: "attempt"; attemptId: string }` → `/attempt/{attemptId}`
- **Functions**:
  - `formatAppRoute(route)`: Canonicalizes an `AppRoute` to its URL path (URI-encoding `traceId`, `flagId`, `runId`, `attemptId`; collapsing default tabs like `overview`/`general`/`catalog`/`agents` to parent paths).
  - `parseAppRoute(pathname)`: Strips query/hash (`split(/[?#]/, 1)`), `decodeURIComponent`-decodes each segment safely (returning `null` on malformed encoding or invalid segments/days outside `1..25`), and returns `AppRoute | null`.
  - `parseLegacyQueryRoute(search)`: Maps legacy query-parameter links (`?view=evals&run=...&trace=...`, `?attempt=...`, `?flag=...`, `?trace=...`) to canonical `AppRoute` objects for seamless URL migration.
  - `traceRouteHref(traceId)`, `reportRouteHref(flagId)`, `attemptRouteHref(attemptId)`: Convenience `formatAppRoute` wrappers used across diagnostics, reports, and coaching links.

### `lib/timecode.ts`
The one place a length of time is turned into text. `formatTimecode(ms, { floor? })` writes `mm:ss`, or `h:mm:ss` from an hour up; it rounds to the nearest second unless `floor` is set for a running clock. `formatDuration(ms, { msBelow? })` writes milliseconds below `msBelow` (default 1000), seconds with one decimal below a minute, and timecode from a minute up (59,950ms and above goes to timecode so nothing prints "60.0s"). Pure functions with no imports, covered by `tests/timecode.test.ts`. The rule and its two exceptions are in [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]].

### `components/app-provider.tsx`
- **`AppProvider`** (`"use client"`): Wraps `<MantineProvider theme={theme} forceColorScheme="dark">`.
- **Theme Tokens**: Defines `"mint"` (10-stop green/mint accent scale, `primaryShade: 5`) and `"dark"` (10-stop slate/teal-dark scale), `DM Sans` body font, `Manrope` headings, `SFMono-Regular`/Consolas mono, `defaultRadius: "md"`, `autoContrast: true`.
- **Component Defaults**: Extends Mantine `Button` (`duo-button-label`), `TextInput`, `Textarea`, `Select`, `Paper`, `NavLink` (`duo-nav-link`, `variant: "light"`), `Menu` (`withinPortal: true`), and `Modal` (`centered: true`, dark blurred overlay).

### `app/globals.css` & `app/mantine.css`
- **`app/globals.css`** (~10,915 lines): Imports Google Fonts (`DM Sans`, `Manrope`), defines `:root` color/spacing/typography tokens (`--bg: #101619`, `--sidebar: #0c1215`, `--panel: #161e22`, `--line: #293338`, `--mint: #b8eacb`, `--amber: #e8c48b`, `--wf-tone-*`, `--space-*`, `--page-max-width: 1400px`, `--type-*`), and styles every app surface including shell layout, `.split-pane`, `.toast-deck`/`.toast-stack`, `.wb-*` modular workbench rails/docks/headers, Today/Progress/Settings/Diagnostics/Evals/Reflection/AoC views, and report/feedback overlays.
- **`app/mantine.css`** (~1,442 lines): Bridges Mantine component internals with legacy layout classes (`/* Mantine owns controls; legacy classes continue to own the workspace layout. */`), sets badges to 12px sentence-case tags with `--radius-sm` corners, themes `.duo-nav-link`, `.duo-prepare-modal`, `.duo-test-tabs`, `.duo-case-tabs`, and owns the `.reflection-workspace` / timeline / playback scrubber / assessment inspector styles.

## Internal Logic

```mermaid
flowchart TD
    REQ[Incoming Request] --> ROOT[app/page.tsx]
    REQ --> SLUG[app/slug/page.tsx]
    SLUG --> PARSE[parseAppRoute]
    PARSE -->|null| NF[next/navigation notFound]
    PARSE -->|valid AppRoute| WS[workspace-controller]
    ROOT --> WS
    LAY[app/layout.tsx] --> PROV[components/app-provider.tsx]
    PROV --> CSS[app/globals.css + app/mantine.css]
    WS --> ROUTES[lib/routes.ts]
    class WS internal-link;
```

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Connects to**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]], [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]
- **Used by**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]], [[features/agent-eval-suite|Agent Eval Suite]], [[features/assessment-and-recording|Assessment and Recording]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Related Concepts**: [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]
- **Related Decisions**: [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]]
- **Related Interfaces**: [[interfaces/workspace-route-contract|Workspace Route Contract]]
