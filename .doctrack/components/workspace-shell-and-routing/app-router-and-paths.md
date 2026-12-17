---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - app/layout.tsx
  - components/brand-icon.tsx
  - public/brand/icon-32.png
  - public/brand/icon-48.png
  - public/brand/icon-180.png
  - public/brand/icon-192.png
  - public/brand/icon-512.png
  - public/manifest.webmanifest
  - app/page.tsx
  - app/[...slug]/page.tsx
  - app/not-found.tsx
  - app/error.tsx
  - app/global-error.tsx
  - app/page-load-error.tsx
  - app/page-load-error.module.css
  - lib/routes.ts
  - lib/timecode.ts
  - components/app-provider.tsx
  - lib/site-theme.ts
  - app/mantine.css
  - app/globals.css
last_updated: 2026-12-17
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
related:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]"
  - "[[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]"
  - "[[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]]"
  - "[[interfaces/workspace-route-contract|Workspace Route Contract]]"
aliases:
  - "App Router and Paths"
summary: "Provides the Next.js App Router entry points, forced-dark Mantine v8 theme configuration, global design tokens/stylesheets, and bidirectional canonical URL path parsing/formatting (AppRoute) so every deep link resolves into the persistent client workspace shell."
---

# App Router and Paths

> [!abstract] At a glance
> Root and catch-all Next.js App Router pages validate incoming URLs via `parseAppRoute` and mount the shared `Workspace` tree without reloading on client route changes. Mantine dark theme overrides, global CSS tokens, and duration formatters live alongside the router contract.

## Responsibility
Provides the Next.js App Router entry points, forced-dark Mantine v8 theme configuration, global design tokens/stylesheets, and bidirectional canonical URL path parsing/formatting (`AppRoute`) so every deep link resolves into the persistent client workspace shell.

## Architecture & Key Symbols

### `app/layout.tsx`
- Supplies metadata, browser/Apple/IDE icons, and `BrandIcon` beside the wordmark, generating icons via [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]].
- **`RootLayout`**: Imports `@mantine/core/styles.css`, `./globals.css`, and `./mantine.css`, forces dark mode on `<html>` (`mantineHtmlProps`, `data-mantine-color-scheme="dark"`, `style={{ colorScheme: "dark" }}`), and wraps `{children}` in `<AppProvider>`.

> [!info]- Details: metadata, titles, and ColorSchemeScript omission
> - Root layout uses the 32px browser icon and 180px Apple touch icon; the IDE manifest supplies 192px and 512px install icons. `BrandIcon` renders the 48px asset at 24px with empty alt text beside the wordmark.
> - Workspace renders its own `<title>` starting with Cue2Code plus the view or session state; the standalone IDE uses page metadata and 404 renders `Cue2Code · Page not found`.
> - `RootLayout` omits `ColorSchemeScript` because the forced scheme already sets the attribute and inline scripts trigger `"Encountered a script tag while rendering React component"` on browser renders such as not-found.

### `app/page.tsx` & `app/[...slug]/page.tsx`
- **`app/page.tsx` (`Page`)**: Server entry for `/` composing `<ToastProvider>`, `<ReportProblemProvider>`, `<AiFeedbackProvider>`, and `<Workspace initialPath="/" />`.
- **`app/[...slug]/page.tsx` (`RoutePage`)**: Catch-all server route (`params: Promise<{ slug: string[] }>`), calling `notFound()` if `parseAppRoute(pathname)` returns `null` or mounting `<Workspace initialPath={pathname} />`.
- **`app/not-found.tsx` (`NotFound`)**: Renders a dark `.not-found-page` with `EmptyState` (`"Page not found"`) and a `"Go to Today"` link to `/`.

> [!info]- Details: catch-all encoding
> - `RoutePage` reconstructs `pathname = "/" + slug.map((s) => encodeURIComponent(s)).join("/")` so encoded segments pass `parseAppRoute` validation without duplicating page shells.

### Error boundaries
- `app/error.tsx` handles page/layout runtime errors and `app/global-error.tsx` handles root layout failures.
- Both render `app/page-load-error.tsx` with a Cue2Code title, Reload, and Go back (defaulting to Today), using fallback CSS tokens when root styles fail.

### `lib/routes.ts`
Defines the canonical URL contract (`AppRoute`) shared across Next.js routing, client `window.history` synchronization, and cross-feature deep links:
- **Tab/Page Union Types**:
  - `ProgressTabId`: `"overview" | "skills" | "sessions" | "evidence" | "earlier"`
  - `AgentsTabId`: `"agents" | "workflows" | "usage" | "feedback"`
  - `SettingsPageId`: `"general" | "connections" | "data" | "reports"`
  - `EvalsTabId`: `"catalog" | "overview" | "matrix" | "traces" | "docs"`
- **`AppRoute` Discriminated Union**:
  - `{ view: "today" }` -> `/` (also accepts `/today`)
  - `{ view: "catalog" }` -> `/catalog`
  - `{ view: "aoc"; day?: number }` -> `/aoc` or `/aoc/day/{1..25}`
  - `{ view: "history"; tab: ProgressTabId }` -> `/progress` (`overview`) or `/progress/{tab}`
  - `{ view: "agents"; tab: AgentsTabId; traceId?: string }` -> `/agents`, `/agents/workflows[/{traceId}]`, `/agents/usage`, `/agents/feedback`
  - `{ view: "evals"; tab: EvalsTabId; runId?: string; traceId?: string }` -> `/evals` (`catalog`), `/evals/docs`, `/evals/runs/{runId}`, `/evals/runs/{runId}/matrix`, `/evals/runs/{runId}/traces[/{traceId}]`
  - `{ view: "settings"; page: SettingsPageId; flagId?: string }` -> `/settings` (`general`), `/settings/{page}`, `/settings/reports/{flagId}`, plus legacy `/agents/reports` and `/agents/flags`
  - `{ view: "extension" }` -> `/extension` (single segment)
  - `{ view: "attempt"; attemptId: string }` -> `/attempt/{attemptId}`
- **Functions**:
  - `formatAppRoute(route)`: Canonicalizes an `AppRoute` to its URL path, URI-encoding IDs and omitting default tab segments (`overview`, `general`, `catalog`, `agents`).
  - `parseAppRoute(pathname)`: Strips query/hash (`split(/[?#]/, 1)`), safely decodes segments (`decodeURIComponent`), rejects out-of-range days outside `1..25`, and returns `AppRoute | null`.
  - `parseLegacyQueryRoute(search)`: Converts legacy query links (`?view=evals&run=...&trace=...`, `?attempt=...`, `?flag=...`, `?trace=...`) to canonical `AppRoute` objects.
  - `traceRouteHref(traceId)`, `reportRouteHref(flagId)`, `attemptRouteHref(attemptId)`: `formatAppRoute` wrappers for diagnostics, reports, and coaching links.

### `lib/timecode.ts`
The sole time formatting utility (`formatTimecode(ms, { floor? })` and `formatDuration(ms, { msBelow? })`), covered by `tests/timecode.test.ts` with conventions defined in [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]].

> [!info]- Details: formatting rules
> - `formatTimecode` outputs `mm:ss` or `h:mm:ss` rounded to the nearest second unless `floor` is set.
> - `formatDuration` outputs milliseconds below `msBelow` (default 1000), tenths of seconds under one minute, and timecode at 59,950ms and above so `"60.0s"` never appears.

### `components/app-provider.tsx`
- **`AppProvider`** (`"use client"`): Wraps `<MantineProvider theme={theme} forceColorScheme="dark">`.
- **Theme Tokens**: Defines `"mint"` (`primaryShade: 5`), `"dark"`, `DM Sans` body, `Manrope` headings, `SFMono-Regular`/Consolas mono, `defaultRadius: "md"`, `autoContrast: true`, and `500` weights (`fontWeights.medium`, `headings.fontWeight`).
- **Component Defaults**: Extends `Button` (`duo-button-label`), `TextInput`, `Textarea`, `Select`, `Paper`, `NavLink` (`duo-nav-link`, `variant: "light"`), `Menu` (`withinPortal: true`), and `Modal` (`centered: true`).

### `app/globals.css` & `app/mantine.css`
- **`app/globals.css`** (~10,915 lines): Defines `:root` palette, spacing, and typography tokens alongside layout styles for shell panes, `.split-pane`, `.toast-deck`/`.toast-stack`, and `.wb-*` rails.
- **`app/mantine.css`** (~1,442 lines): Bridges Mantine internals with workspace classes (`/* Mantine owns controls; legacy classes continue to own the workspace layout. */`), badges (`--radius-sm`), tabs, and reflection workspace styles.

> [!info]- Details: CSS tokens and bridged classes
> - `:root` tokens include `--bg: #101619`, `--sidebar: #0c1215`, `--panel: #161e22`, `--line: #293338`, `--mint: #b8eacb`, `--amber: #e8c48b`, `--wf-tone-*`, `--space-*`, `--page-max-width: 1400px`, `--type-*`, `.pill.warn`, and aspect-preserving problem diagrams.
> - `app/mantine.css` styles `.duo-nav-link`, `.duo-prepare-modal`, `.duo-test-tabs`, `.duo-case-tabs`, `.reflection-workspace`, timeline scrubbers, and assessment inspectors.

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

