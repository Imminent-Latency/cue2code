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
  - app/mantine.css
  - app/globals.css
last_updated: 2026-12-13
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

## Responsibility
Provides the Next.js App Router entry points, forced-dark Mantine v8 theme configuration, global design tokens/stylesheets, and bidirectional canonical URL path parsing/formatting (`AppRoute`) so every deep link resolves into the persistent client workspace shell.

## Architecture & Key Symbols

### `app/layout.tsx`
- The root layout supplies the shared description, the 32px browser icon and the 180px Apple touch icon. The IDE manifest supplies 192px and 512px install icons. `BrandIcon` displays the 48px asset at 24px beside the wordmark with empty alt text because the adjacent wordmark names the product. The web and extension icons come from the same generator in [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]. The workspace renders its own `<title>` with the Cue2Code name first, followed by the visible view or session state. The standalone IDE supplies its title through page metadata, and the 404 page renders `Cue2Code · Page not found`.
- **`RootLayout`**: Imports `@mantine/core/styles.css`, `./globals.css`, and `./mantine.css`. Sets `mantineHtmlProps`, `data-mantine-color-scheme="dark"` and `style={{ colorScheme: "dark" }}` on `<html>`, and wraps `{children}` in `<AppProvider>`. The layout renders no `ColorSchemeScript`: with a forced scheme that inline script only sets the same attribute, and React logs "Encountered a script tag while rendering React component" for it when the layout renders in the browser, as it does for the not-found page.

### `app/page.tsx` & `app/[...slug]/page.tsx`
- **`app/page.tsx` (`Page`)**: Server entry for `/` that composes `<ToastProvider>`, `<ReportProblemProvider>`, `<AiFeedbackProvider>`, and `<Workspace initialPath="/" />`.
- **`app/[...slug]/page.tsx` (`RoutePage`)**: Catch-all server route (`params: Promise<{ slug: string[] }>`). Reconstructs `pathname = "/" + slug.map((s) => encodeURIComponent(s)).join("/")` (re-encoding each segment for `parseAppRoute` validation), calls `notFound()` when `parseAppRoute(pathname)` returns `null`, and otherwise mounts the identical provider stack with `<Workspace initialPath={pathname} />`.
- Both pages render the same `Workspace` tree so deep links hit SSR validation without duplicating page shells.
- **`app/not-found.tsx` (`NotFound`)**: Renders for `notFound()` inside the root layout: a dark `.not-found-page` with the shared `EmptyState` ("Page not found") and a "Go to Today" link to `/`. Next's default 404 follows the OS colour scheme and rendered white.

### Error boundaries
- `app/error.tsx` handles unexpected runtime errors in pages and nested layouts. `app/global-error.tsx` handles failures that escape that boundary, including root layout failures.
- Both render `app/page-load-error.tsx` with a Cue2Code title, Reload, and Go back. Go back opens Today when the tab has no prior entry. The global boundary supplies its own document and the stylesheet has fallback colors and fonts for when the root layout fails.

### `lib/routes.ts`
Defines the canonical URL contract (`AppRoute`) shared across Next.js routing, client `window.history` synchronization, and cross-feature deep links:
- **Tab/Page Union Types**:
  - `ProgressTabId`: `"overview" | "skills" | "sessions" | "evidence" | "earlier"`
  - `AgentsTabId`: `"agents" | "workflows" | "usage" | "feedback"`
  - `SettingsPageId`: `"general" | "connections" | "data" | "reports"`
  - `EvalsTabId`: `"catalog" | "overview" | "matrix" | "traces" | "docs"`
- **`AppRoute` Discriminated Union**:
  - `{ view: "today" }` → `/` (also accepts `/today`)
  - `{ view: "catalog" }` → `/catalog`
  - `{ view: "aoc"; day?: number }` → `/aoc` or `/aoc/day/{1..25}`
  - `{ view: "history"; tab: ProgressTabId }` → `/progress` (`overview`) or `/progress/{tab}`
  - `{ view: "agents"; tab: AgentsTabId; traceId?: string }` → `/agents`, `/agents/workflows[/{traceId}]`, `/agents/usage`, `/agents/feedback`
  - `{ view: "evals"; tab: EvalsTabId; runId?: string; traceId?: string }` → `/evals` (`catalog`), `/evals/docs`, `/evals/runs/{runId}`, `/evals/runs/{runId}/matrix`, `/evals/runs/{runId}/traces[/{traceId}]`
  - `{ view: "settings"; page: SettingsPageId; flagId?: string }` → `/settings` (`general`), `/settings/{page}`, or `/settings/reports/{flagId}`. Former `/agents/reports` and `/agents/flags` paths also open Settings → Reports, including detail links.
  - `{ view: "extension" }` → `/extension` (exactly one segment)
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
- **Theme Tokens**: Defines `"mint"` (10-stop green/mint accent scale, `primaryShade: 5`) and `"dark"` (10-stop slate/teal-dark scale), `DM Sans` body font, `Manrope` headings, `SFMono-Regular`/Consolas mono, `defaultRadius: "md"`, `autoContrast: true`. `fontWeights.medium` and `headings.fontWeight` are both `"500"`, the heavier of the app's two weights (Mantine's defaults are 600 and 700).
- **Component Defaults**: Extends Mantine `Button` (`duo-button-label`), `TextInput`, `Textarea`, `Select`, `Paper`, `NavLink` (`duo-nav-link`, `variant: "light"`), `Menu` (`withinPortal: true`), and `Modal` (`centered: true`, dark blurred overlay).

### `app/globals.css` & `app/mantine.css`
- **`app/globals.css`** (~10,915 lines): Imports Google Fonts (`DM Sans`, `Manrope`), defines `:root` color/spacing/typography tokens (`--bg: #101619`, `--sidebar: #0c1215`, `--panel: #161e22`, `--line: #293338`, `--mint: #b8eacb`, `--amber: #e8c48b`, `--wf-tone-*`, `--space-*`, `--page-max-width: 1400px`, `--type-*`), and styles every app surface including shell layout, `.split-pane`, `.toast-deck`/`.toast-stack`, `.wb-*` modular workbench rails/docks/headers, Today/Progress/Settings/Diagnostics/Evals/Reflection/AoC views, and report/feedback overlays. The shared `.pill.warn` style applies amber text to warning labels. Problem diagrams scale to the width of the description pane while preserving their aspect ratio.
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

