---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - lib/toast-queue.ts
  - components/overlay-toast.tsx
last_updated: 2026-12-14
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
summary: "Provides a priority-ordered, deduplicated notification queue (lib/toast-queue.ts) and an interactive stacked ToastDeck (ToastProvider + useManagedToast) with RAF-animated auto-dismiss rings, wheel/button deck cycling, and content-keyed dismissal tracking."
---

# Overlay Toast System

> [!abstract] At a glance
> `lib/toast-queue.ts` sorts active notifications by severity and timestamp, suppressing duplicate inline-busy banners during review turns. `ToastProvider` and `ToastDeck` render those items in an interactive stacked card deck with `requestAnimationFrame` countdown rings and content-keyed dismissal memory.

## Responsibility
Provides a priority-ordered, deduplicated notification queue (`lib/toast-queue.ts`) and an interactive stacked `ToastDeck` (`ToastProvider` + `useManagedToast`) with RAF-animated auto-dismiss rings, wheel/button deck cycling, and content-keyed dismissal tracking.

## Architecture & Key Symbols

### `lib/toast-queue.ts`
- **`ToastVariant`**: `"error" | "warning" | "working" | "info" | "success"`
- **`TOAST_PRIORITY`**: `error: 400`, `warning: 300`, `working: 200`, `info: 150`, `success: 100`.
- **`ToastQueueItem`**: `{ id, variant, priority, contentKey, updatedAt, seq, dismissible, durationMs }`.
- **Helpers**:
  - `resolveToastPriority(variant, override?)`: Returns finite numeric `override` or `TOAST_PRIORITY[variant]`.
  - `sortToastQueue(items)`: Deterministic comparator: higher `priority` -> newer `updatedAt` -> higher `seq` -> lexicographical `id`.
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
  - **>1 items (collapsed)**: Renders up to 3 layered cards (`data-depth` `0..2`, peek cards clickable and `aria-hidden`) supporting wheel scrolling (`32` delta threshold), prev/next buttons, and `"Expand all (N)"`.
  - **>1 items (expanded)**: Renders `.toast-expanded-list` (`role="region"`), supports `Escape` to collapse, and shows `"Dismiss all"` when `dismissibleCount >= 2`.
- **`ToastProvider` & `useManagedToast(id, config | null)`**:
  - Stores `entries: Map<string, ToastDeckItem>` and `dismissedByKey: Map<string, string>` (`id -> contentKey`) so dismissed items stay hidden until `contentKey` changes.
  - `upsert` preserves `updatedAt` and `seq` when `contentKey` and metadata have not changed, preventing deck reordering on parent re-renders.
  - When the top item signature (`id:seq`) changes, `activeIndex` resets to `0`.
  - `useManagedToast(id, config | null)` declaratively registers/updates a toast and cleans it up on `null` or unmount.
- **Placement (`app/globals.css`)**: Anchors `.toast-stack` bottom-right on standard pages and top-center inside the toolbar on full-height session views, sizing deck controls via `--type-caption`.

> [!info]- Details: viewport placement rules
> - On standard pages, `.toast-stack` sits bottom-right using `--toast-deck-right` / `--toast-deck-bottom` (default `--space-6`, width `min(440px, 100vw − 108px)`) and shifts above the picker bar when `body.report-picking-active` is set.
> - Full-height session views (`body:has(.assessment-workbench)`, `body:has(.reflection-workspace)`, `body:has(.learning-page)`) dock `.toast-stack` top-center (`top: 6px; left: 50%; transform: translateX(-50%)`) as `32px` pills with `+5px`/`+10px` downward peek cards, dropping below the toolbar (`top: 52px`) at `max-width: 960px`. Deck count and buttons use `--type-caption` (12px).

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

