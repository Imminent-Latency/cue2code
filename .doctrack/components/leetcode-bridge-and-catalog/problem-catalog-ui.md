---
feature: "[[features/leetcode-bridge-and-catalog]]"
type: component
files:
  - components/problem-catalog.tsx
  - components/problem-description.tsx
last_updated: 2026-12-12
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
depends_on:
  - "[[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
aliases:
  - "Problem Catalog UI"
summary: "Renders the live searchable/paginated LeetCode problem browser (ProblemCatalog) backed by the Chrome extension bridge and the sanitized, example-card-grouped problem statement renderer..."
---

# Problem Catalog UI

## Responsibility
Renders the live searchable/paginated LeetCode problem browser (`ProblemCatalog`) backed by the Chrome extension bridge and the sanitized, example-card-grouped problem statement renderer (`ProblemDescription`).

## Architecture & Key Symbols

### `components/problem-catalog.tsx`
- **`ProblemCatalogProps`**: `{ onChoose: (slug: string) => void; disabled: boolean; connection: BridgeConnection; onBridgeAction: () => void; onRecheck: () => void }`.
- **`ProblemCatalog` (default export)**:
  - Debounces (`300`ms) `bridge("list", { search, difficulty, skip, limit: 20 })` calls whenever `search`, `difficulty`, `skip`, or bridge connection state changes (skipping when `!connection.bridgeReachable && connection.kind !== "checking"`).
  - Resets `skip` to `0` on search text change or Mantine `Select` difficulty change (`all | EASY | MEDIUM | HARD`).
  - Surfaces transient fetch errors via `useManagedToast("problem-catalog-error", ...)` (`variant: "error"`, `durationMs: null`, `dismissible: true`).
  - **Offline Fallback**: When `!data && !loading && !connection.bridgeReachable`, displays `EmptyState` with connection remediation (`onBridgeAction`, `onRecheck`) and a `"Try local exercise"` button calling `onChoose(demoProblem.titleSlug)` from `lib/demo.ts`.
  - **Connection states, one pattern each** (see [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]): while the bridge is being checked the list area is a `Panel` with a spinner `EmptyState` ("Checking for Cue2Code Bridge…"); an unreachable bridge is the `EmptyState` above; a reachable bridge that is signed out is one `.inline-notice` row above the working list (message left, `connectionActions(true)` right); a failed list request is an `EmptyState` with the error in a `role="status"` span and "Retry problem list". The main action's icon follows the action: `ArrowRight` for extension setup, `ArrowUpRight` when it opens a site, `RotateCcw` when it checks again.
  - **Problem Table & Pagination**: Renders `.problem-row` buttons displaying padded `questionFrontendId`, `title`, difficulty badge, and `Premium`/`Available` status, plus 20-item `Previous page` / `Next page` controls.

### `components/problem-description.tsx`
- **`formatProblem(html: string): string`**:
  - Sanitizes raw LeetCode HTML into a detached DOM fragment with DOMPurify. Resolves each image URL against LeetCode and permits HTTPS sources from `leetcode.com` and `assets.leetcode.com`. Images preserve their alt text, send no referrer, and load directly in the browser. The sanitizer drops responsive source overrides and inline styles.
  - Returns an empty description when the sanitizer produces no fragment.
  - Strips empty `<p>` nodes (including `&nbsp;`-only paragraphs), and groups `Example N:` sections into `<section class="problem-example"><h4>Example N</h4>...</section>` cards until hitting `Constraints:` or `Follow-up:` headings.
- **`ProblemDescription` (default export)**: Memoizes `formatProblem(content)` on the client (`typeof window === "undefined" ? "" : ...`) and renders `<div className="problem-description" dangerouslySetInnerHTML={{ __html: html }} />`.

## Internal Logic

```mermaid
flowchart TD
    INPUT[Search / Difficulty / Page] -->|300ms debounce| RPC[bridge list]
    RPC -->|OK| TABLE[Paginated Problem Rows]
    RPC -->|Offline / Error| OFF[EmptyState + Demo Fallback + Toast]
    TABLE -->|onChoose slug| ATT[Assessment Problem Fetch]
    ATT --> DESC[ProblemDescription]
    DESC --> PURIFY[DOMPurify + Example Card Grouping]
```

## Relationships
- **Part of**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]
- **Uses**: [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]] (`bridge`, `BridgeConnection`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`useManagedToast`, `components/ui.tsx`)
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`Workspace` `/catalog` view), [[features/assessment-and-recording|Assessment and Recording]] (`ProblemDescription` inside active attempt/review)

When the extension is missing, or reachable without LeetCode access, the action is "Open extension setup" (`onOpenExtensionSetup`), which opens the `/extension` screen ([[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]]). Catalog requests wait for a reachable bridge.
