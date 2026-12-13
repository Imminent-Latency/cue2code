---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - lib/toast-queue.ts
  - components/overlay-toast.tsx
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]]"
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]"
aliases:
  - "Overlay Toast System"
summary: "Provides a priority-ordered, deduplicated notification queue (lib/toast-queue.ts) and an interactive stacked ToastDeck (ToastProvider + useManagedToast) with RAF-animated auto-dismiss rings,..."
---

# Overlay Toast System

## Responsibility
Provides a priority-ordered, deduplicated notification queue (`lib/toast-queue.ts`) and an interactive stacked `ToastDeck` (`ToastProvider` + `useManagedToast`) with RAF-animated auto-dismiss rings, wheel/button deck cycling, and content-keyed dismissal tracking.

## Architecture & Key Symbols

### `lib/toast-queue.ts`
- **`ToastVariant`**: `"error" | "warning" | "working" | "info" | "success"`
- **`TOAST_PRIORITY`**: `error: 400`, `warning: 300`, `working: 200`, `info: 150`, `success: 100`.
- **`ToastQueueItem`**: `{ id, variant, priority, contentKey, updatedAt, seq, dismissible, durationMs }`.
- **Helpers**:
  - `resolveToastPriority(variant, override?)`: Returns finite numeric `override` or `TOAST_PRIORITY[variant]`.
  - `sortToastQueue(items)`: Deterministic comparator: higher `priority` → newer `updatedAt` → higher `seq` → lexicographical `id`.
  - `stepToastIndex(currentIndex, delta, total)`: Clamps navigation index to `[0, total - 1]`.
  - `visibleCollapsedSlice(sorted, activeIndex, maxDepth = 3)`: Returns up to `maxDepth` slices starting at `activeIndex` for the stacked deck view.
  - `shouldSuppressInlineBusyToast({ inReviewOrCoaching, busy })`: Suppresses redundant `workspace-busy` toasts (`"Reviewing the evidence"`, `"Talking through your reasoning"`, `"Stopping"`) when check-in/coaching panes already render an inline progress spinner.

### `components/overlay-toast.tsx`
- **Constants & SVG Math**:
  - `DEFAULT_TOAST_DURATION_MS = 15_000`
  - `TOAST_RING_RADIUS = 11.5`, `TOAST_RING_CIRCUMFERENCE`, `toastRingDashOffset(remainingRatio, circumference)`.
- **`OverlayToast`**:
  - Renders icon per variant (`AlertCircle`, `AlertTriangle`, spinning `LoaderCircle`, `Info`, `CheckCircle2`) and resolves ARIA `role` (`"alert"` for `error`/`warning`, `"status"` otherwise).
  - When `durationMs > 0 && onDismiss`, drives an SVG progress ring via `requestAnimationFrame`, pausing countdown on `mouseEnter` / `focus` and resuming on `mouseLeave` / `blur` (when focus leaves the toast element).
- **`ToastDeck`**:
  - **0 items**: Renders `null`.
  - **1 item**: Renders a single `<OverlayToast>` inside `.toast-stack`.
  - **>1 items (collapsed)**: Renders up to 3 layered cards (`data-depth` `0..2`, peek cards clickable to focus and `aria-hidden`), supports wheel scrolling with a `32` delta threshold to step `activeIndex`, prev/next buttons, and `"Expand all (N)"`.
  - **>1 items (expanded)**: Renders `.toast-expanded-list` (`role="region"`), supports `Escape` to collapse, and shows `"Dismiss all"` when `dismissibleCount >= 2`.
- **`ToastProvider` & `useManagedToast(id, config | null)`**:
  - `ToastProvider` stores `entries: Map<string, ToastDeckItem>` and `dismissedByKey: Map<string, string>` (`id -> contentKey`). Dismissing hides a toast only for its current `contentKey`; if `contentKey` changes later (or a reshow counter increments), it automatically resurfaces.
  - `upsert` preserves `updatedAt` and `seq` when `contentKey` and metadata have not changed, preventing deck reordering on parent re-renders.
  - When the top item signature (`id:seq`) changes, `activeIndex` resets to `0`.
  - `useManagedToast(id, config | null)` declaratively registers/updates a toast and cleans it up on `null` or unmount.
- **Placement (`app/globals.css`)**: On standard pages, `.toast-stack` is fixed bottom-right (`right`/`bottom` from `--toast-deck-right` / `--toast-deck-bottom`, default `--space-6`; width `min(440px, 100vw − 108px)`, right-aligned), so it never covers the breadcrumb bar, the Report button, or page headers, and steps up above the report picker bar when `body.report-picking-active` is active. Full-height session views (`body:has(.assessment-workbench)` for LeetCode/AoC problem editors and `/ide`, `body:has(.reflection-workspace)` for check-in/coaching, and `body:has(.learning-page)` for focused practice) dock `.toast-stack` top-center inside the empty middle of the top toolbar strip (`top: 6px; left: 50%; transform: translateX(-50%)`) with compact `32px` pills and downward-stacking peek cards (`+5px`/`+10px`), stepping cleanly below the toolbar (`top: 52px`) at `max-width: 960px` so code, check-in questions, and chat messages remain unobstructed. Deck count and buttons use `--type-caption` (12px).

## Internal Logic

```mermaid
flowchart TD
    HOOK[useManagedToast] -->|upsert / remove| PROV[ToastProvider]
    PROV -->|filter dismissedByKey| SORT[sortToastQueue]
    SORT --> DECK{Total visible}
    DECK -->|1| SINGLE[OverlayToast + RAF Ring]
    DECK -->|2+ collapsed| STACK[visibleCollapsedSlice max 3]
    DECK -->|2+ expanded| LIST[Expanded List + Dismiss All]
```

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Used by**: [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]], [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]
