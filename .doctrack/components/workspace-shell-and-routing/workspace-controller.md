---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/workspace.tsx
  - components/today-view.tsx
  - lib/sidebar-session.ts
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]]"
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]"
  - "[[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]"
  - "[[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
related:
  - "[[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]"
  - "[[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]]"
  - "[[decisions/chose-c-squared-placeholder-logo|Chose the \"c squared\" Mark as a Placeholder Logo]]"
aliases:
  - "Workspace Controller"
summary: "Acts as the persistent client coordinator (Workspace) that owns global navigation/URL synchronization, multi-profile teardown, bridge/runtime connection polling, attempt Web Lock ownership, live Assessment / post-attempt Review orchestration, managed toast registration, and delegates the home screen to the pure TodayView."
---

# Workspace Controller

> [!abstract] At a glance
> `Workspace` coordinates client path routing, bridge and agent status polling, Web Lock attempt ownership, `Recorder` event flushing, profile teardown, and live Assessment or Review transitions inside one persistent tree. `TodayView` renders the stateless home dashboard underneath it.

## Responsibility
Acts as the persistent client coordinator (`Workspace`) that owns global navigation/URL synchronization, multi-profile teardown, bridge/runtime connection polling, attempt Web Lock ownership, live `Assessment` / post-attempt `Review` orchestration, managed toast registration, and delegates the home screen to the pure `TodayView`.

## Architecture & Key Symbols

### `components/workspace.tsx`
- **Navigation & URL Sync**:
  - `View`: `"today" | "catalog" | "aoc" | "history" | "agents" | "evals" | "settings" | "extension" | "attempt"`
  - `PRIMARY_NAV`: Sidebar items (`today`, `catalog`, `aoc`, `history`, `agents`, `evals`) with Settings, Docs, host `Workspace.accountMenu`, and `AiAllowanceMeter` (`useAiAllowance`) in `.sidebar-footer`.
  - `navigate(next, sub?)`: Pauses active attempts on exit, keeps last-used subtabs unless `sub` is supplied, pushes URLs via `syncBrowserUrl(targetRoute, "push")`, reloads state, and throttles `checkBridge()` (`>3s`).
  - Settings → Reports mounts the active profile's `ReviewFlags` panel and synchronizes selected report IDs with browser history.
  - Initial mount & `popstate`: Hydrates cached bridge/agent status (`readCachedBridgeConnection`, `readCachedAgentStatus`), normalizes `parseLegacyQueryRoute` or `parseAppRoute`, and gates `/` auto-resume via `isOngoingAttemptSummary`.
  - Browser tab titles open with `Cue2Code` followed by section/subpage labels, day numbers for AoC, `SESSION_PHASE_LABELS` during attempts, or `Cue2Code · Welcome` for onboarding.
  - `showOnboarding`: True when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`, rendering `<WelcomeOnboarding>`.
  - Extension setup: Renders `<ExtensionSetupWizard>` when `view === "extension"`, storing return view in `extensionReturnRef` and wrapping `recheckExtension`, `watchExtension(site)`, and `signInThroughExtension(site)`.

> [!info]- Details: sidebar footer, hydration, and extension return
> - Settings and Docs pass to `ProfileSwitcher` via `menuExtras`, with `Workspace.accountMenu` appended after a divider ([[decisions/chose-profile-menu-for-settings-docs-and-account|Chose the Profile Menu for Settings, Docs and Account Entries]]). `useAiAllowance` in `components/ai-allowance.tsx` runs only when `state.aiConfiguration` exists. `handleSidebarLinkClick` preserves modified/middle clicks.
> - `navigate` calls `reload()` and clears `openAttemptKey`. On `/`, `localStorage.getItem(openAttemptKey(mode, profileId))` is gated by `isOngoingAttemptSummary` (`lib/sidebar-session.ts`) alongside `parseAppRoute(window.location.pathname)`, clearing stale keys; lazy re-hydration populates `attempt.problem` from `c2c-problem-cache` or `bridge("problem")` when `connection.isSignedIn` becomes ready for `Recorder` and `Assessment` (`key={attempt.id}`).
> - `SESSION_PHASE_LABELS` comes from `components/practice-library.tsx`; pausing/resuming updates the document title at the same URL. `navigate("extension")` saves the return path in `extensionReturnRef`, falling back to Today on direct load ([[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]).

- **Attempt Recording, Locking & Lifecycle**:
  - `acquire(id)`: Uses `navigator.locks.request("duo-attempt-" + id, { ifAvailable: true })` to enforce single-tab write ownership; sets `otherTab = true` and makes the editor read-only if another tab holds the lock.
  - `Recorder` & timers: `250ms` interval ticks `setNow(recorder.current?.now() ?? Date.now())`; `800ms` interval flushes buffered events while `phase` is `"active"` or `"paused"`.
  - `changePause(action, reason)`: Handles `visibilitychange` (`tab-hidden`), `window.blur` (`window-blur`), `beforeunload`, and manual pause; resumes flush `Recorder`, warm `cpp().prepare()` / `java().prepare()`, and log `pause-activity`.
  - `finish(expired, accepted?)`: Triggered manually, when `clockRemaining(attempt, now) <= 0`, or automatically when `acceptedSubmission(attempt.jobs)` detects an accepted LeetCode submission. Records `finish`, flushes, calls `POST /api/attempts/{id}` (`action: "finish"` then `"seal"`), and reloads state.
  - Judge polling & `judge(kind, input)`: Verifies `CPP_MIN_BRIDGE_VERSION` for C++23, sends `bridge("start", ...)` with `idempotencyKey`, and polls `"sending" | "judging" | "unknown"` jobs every `2500ms` via `bridge("job")` + `bridge("verify")` + `mergeJob`.

- **Agent Execution & Profiles**:
  - `runAgent(action, message?)`: Manages `agentWork.current` (`AbortController`, `1500ms` attempt polling for non-`"evaluate"` actions), seals attempt if unsealed, invokes `/api/agent`, and retries `"reflect"` once after `1500ms` when `shouldAutoRetryReflectError(msg)` matches.
  - `stopAgent(opts)`: Aborts `agentWork.current` and posts `{ action: "stop", id, discardPending, messageId, scope }`.
  - `teardownSessionForProfileChange()`: Stops running agent work, flushes and pauses `Recorder`, releases the Web Lock, resets view/tab/AoC/eval state to `"today"`, and resets URL to `/`. Used by `handleSwitchProfile`, `handleCreateProfile`, and `handleDeleteProfile` (which also calls `clearProfileBrowserData`).

- **Connection Polling, Catalog Sync & Toasts**:
  - Polls LeetCode (`runBridgeProbe`, `watchLeetCodeLogin`) on focus/visibility (`1.5s`/`3s` cooldown) and `20_000ms` intervals across core views, and polls AoC (`runAocProbe`, `watchAocLogin`) across `aocWatched` screens.
  - Background catalog sync (`useEffect`): When `state.ratings.catalogSync.needsRefresh` and outside backoff, fetches 100-item pages via `bridge("list")` and posts to `/api/catalog-sync`.
  - Registers 10 managed toasts via `useManagedToast` and suppresses redundant inline-spinner busy notices via `shouldSuppressInlineBusyToast`.

- **Shell Chrome**:
  - `.brand` in the sidebar displays the terminal placeholder icon and the `cue2code` wordmark (`cue2` + `.brand-light` `code`) and hides under the narrow `@media (max-width: 900px)` icon-only rail.
  - `.session-nav` quick-return card uses `resolveSidebarSession` (`lib/sidebar-session.ts`) and `openAttemptKey` (`isOngoingAttempt(...)`) so only genuinely ongoing sessions remain pinned.
  - Topbar `.breadcrumb` computes `breadcrumbSection` / `breadcrumbLeaf` (`Workspace › Section › Page`) while `.top-status` renders `TEST MODE` and `<ReportProblemButton compact />`.

- **Internal Subcomponents**:
  - `Assessment`: Wraps `WorkbenchShell` (`inert={paused}`), `WorkbenchToolbar`, `EditorSurface` + `CodeEditor`, `assistance-box`, `WorkbenchWindowDef` panes (`problem`, `tests`, `help`), and pause `Modal` (`zIndex={10000}`).
  - `Review`: Switches between `ReflectionWorkspace` and `FocusedLearning` (`showLearning` initialized from `phase === "learn"` or `phase === "complete" && !!followup`), rendering `Findings`, `ResearchSources` + `AiFeedbackPrompt`, and optional `coached-workspace` `CodeEditor`.
  - `Findings`: Renders `Demonstrated` (`strengths`) and `Focus next` (`gaps`) evidence lists.

> [!info]- Details: pause guards, managed toasts, breadcrumbs, and Assessment panes
> - On `"resume"`, resume aborts if `!document.hasFocus() || document.hidden`; while paused, `pause-activity` logs `pointerdown`, `keydown`, and `wheel` throttled at `5000ms`. `aocWatched` covers AoC, Settings › Connections, extension setup, and welcome onboarding.
> - The 10 registered toast IDs are `workspace-error`, `workspace-connection`, `aoc-connection-alert`, `workspace-cpp-bridge`, `workspace-other-tab`, `workspace-sandbox`, `workspace-connection-pending`, `aoc-connection-pending`, `workspace-busy`, `workspace-notice`. `workspace-connection` skips `bridge:cpp-version` when `workspace-cpp-bridge` covers it (with `"Re-check bridge"` and Settings link); during `inReviewOrCoaching`, `workspace-busy` hides `"Reviewing the evidence"`, `"Talking through your reasoning"`, and `"Stopping"`.
> - `.session-nav` covers `active`/`paused`, unsettled check-in, or non-deferred `review`/`learn`, ignoring past/completed/deferred attempts in `state.attempts`, `open()`, and `mutation()`.
> - Breadcrumbs use `SETTINGS_PAGE_LABELS`, `AGENTS_TAB_LABELS`, local `EVALS_TAB_LABELS` (matching `evals-view.tsx` `PageTabs`), `PROGRESS_TAB_LABELS`, and `Assessment` / `Your session`.
> - `Assessment` toolbar holds home, problem title, difficulty/`TEST SESSION` badges, live timer/pause, Run tests, and Submit + `AssessmentMenu`. Windows map `problem` -> `ProblemDescription`, `tests` -> Mantine `Tabs` for `TestCases` and `JudgeResults` (dock badge count only, none on inner `Results`), `help` -> `JavaHelpChat`. Prepare and pause cards share `.prepare-status` wrapping error details beside `"Retry"`. `Review` groups `ResearchSources` and `AiFeedbackPrompt` in `.learning-summary-meta`.

### `components/today-view.tsx`
- **`TodayView`** (`TodayViewProps`): Stateless Today landing screen displaying `PageHeader` with localized `now` date chip inside `.today-grid`. The chip stays blank until the state loads, because the server's language and time zone can differ from the browser's.
  - `.today-main`: `<ProblemPrescription>` (gated on `connection?.isSignedIn && agentStatus?.signedIn && !state?.sandboxMode`) and `<TodayRatingCard>` (skipping placeholder when `initialSandboxMode` is set).
  - `.today-side`: `Progress` `Panel` displaying `completedCount` (`"assessments finished"`), answered reflection count, and `"View progress"`.

Settings keeps the active tab and header while state loads. Progress waits for the selected profile before mounting its history and renders placeholders for unknown counts. The initial read failure offers a reload. The account page can render independently of practice state.

## Internal Logic

```mermaid
stateDiagram-v2
    [*] --> Hydrating: Mount Workspace(initialPath)
    Hydrating --> Onboarding: showWelcomePicker && !deepLinked && !sandbox
    Hydrating --> SectionView: Today / Catalog / AoC / Progress / Agents / Evals / Settings
    Hydrating --> AttemptActive: /attempt/{id} or openAttemptKey
    SectionView --> PrepareModal: choose(slug)
    PrepareModal --> AttemptActive: start() + acquire(WebLock)
    AttemptActive --> AttemptPaused: blur / hidden / pause()
    AttemptPaused --> AttemptActive: resume() + focus check
    AttemptActive --> AttemptReview: finish() / deadline / accepted job
    AttemptReview --> FocusedPractice: onLearn()
    FocusedPractice --> AttemptReview: reflect
    SectionView --> SectionView: navigate() + pushState
```

