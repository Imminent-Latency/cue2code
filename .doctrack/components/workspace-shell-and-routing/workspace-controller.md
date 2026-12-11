---
feature: workspace-shell-and-routing
type: component
files:
  - components/workspace.tsx
  - components/today-view.tsx
  - components/brand-mark.tsx
last_updated: 2026-12-10
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Workspace Controller

## Responsibility
Acts as the persistent client coordinator (`Workspace`) that owns global navigation/URL synchronization, multi-profile teardown, bridge/runtime connection polling, attempt Web Lock ownership, live `Assessment` / post-attempt `Review` orchestration, managed toast registration, and delegates the home screen to the pure `TodayView`.

## Architecture & Key Symbols

### `components/workspace.tsx`
- **Navigation & URL Sync**:
  - `View`: `"today" | "catalog" | "aoc" | "history" | "agents" | "evals" | "settings" | "attempt"`
  - `PRIMARY_NAV`: Sidebar items (`today`, `catalog`, `aoc`, `history`, `agents`, `evals`) plus divider and `Settings`. Uses `handleSidebarLinkClick` so modifier/middle clicks open standard links while plain left clicks intercept and call `navigate(...)`.
  - `navigate(next, sub?)`: Overloaded navigation helper. Pauses active attempts when leaving `"attempt"`, preserves last-used `settingsPage` / `progressTab` / `agentsTab` unless `sub` is passed, updates `window.history.pushState` via `syncBrowserUrl(targetRoute, "push")`, clears `openAttemptKey`, calls `reload()`, and throttles `checkBridge()` (>3s).
  - Initial mount & `popstate`: Hydrates cached bridge/agent status synchronously (`readCachedBridgeConnection`, `readCachedAgentStatus`), parses `parseLegacyQueryRoute(window.location.search)` (replacing with canonical URL) or `parseAppRoute(window.location.pathname)`, and when landing on `/` checks `localStorage.getItem(openAttemptKey(mode, profileId))` to auto-reopen an active/previous attempt.
  - `showOnboarding`: True when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`, short-circuiting the shell to render `<WelcomeOnboarding>`.
- **Attempt Recording, Locking & Lifecycle**:
  - `acquire(id)`: Uses `navigator.locks.request("duo-attempt-" + id, { ifAvailable: true })` to enforce single-tab write ownership; sets `otherTab = true` and makes the editor read-only if another tab holds the lock.
  - `Recorder` & timers: `250ms` interval ticks `setNow(recorder.current?.now() ?? Date.now())`; `800ms` interval flushes buffered events while `phase` is `"active"` or `"paused"`.
  - `changePause(action, reason)`: Pauses on `visibilitychange` (`tab-hidden`), `window.blur` (`window-blur`), `beforeunload`, or manual click. On `"resume"`, flushes recorder, warms the language engine (`cpp().prepare()` / `java().prepare()`), and aborts resume if `!document.hasFocus() || document.hidden`. While paused, logs throttled (`5000ms`) `pause-activity` events for `pointerdown`, `keydown`, `wheel`.
  - `finish(expired, accepted?)`: Triggered manually, when `clockRemaining(attempt, now) <= 0`, or automatically when `acceptedSubmission(attempt.jobs)` detects an accepted LeetCode submission. Records `finish`, flushes, calls `POST /api/attempts/{id}` (`action: "finish"` then `"seal"`), and reloads state.
  - Judge polling & `judge(kind, input)`: Verifies `CPP_MIN_BRIDGE_VERSION` for C++23, sends `bridge("start", ...)` with `idempotencyKey`, and polls `"sending" | "judging" | "unknown"` jobs every `2500ms` via `bridge("job")` + `bridge("verify")` + `mergeJob`.
- **Agent Execution & Profiles**:
  - `runAgent(action, message?)`: Manages `agentWork.current` (`AbortController`, `1500ms` attempt polling for non-`"evaluate"` actions), seals attempt if unsealed, invokes `/api/agent`, and retries `"reflect"` once after `1500ms` when `shouldAutoRetryReflectError(msg)` matches.
  - `stopAgent(opts)`: Aborts `agentWork.current` and posts `{ action: "stop", id, discardPending, messageId, scope }`.
  - `teardownSessionForProfileChange()`: Stops running agent work, flushes and pauses `Recorder`, releases the Web Lock, resets view/tab/AoC/eval state to `"today"`, and resets URL to `/`. Used by `handleSwitchProfile`, `handleCreateProfile`, and `handleDeleteProfile` (which also calls `clearProfileBrowserData`).
- **Connection Polling, Catalog Sync & Toasts**:
  - Polls LeetCode bridge (`runBridgeProbe`, `watchLeetCodeLogin`) on focus/visibility (1.5s/3s cooldown) and every `20_000ms` on Today/Catalog/Connections; probes AoC bridge (`runAocProbe`, `watchAocLogin`) on AoC/Connections views.
  - Background catalog sync (`useEffect`): When `state.ratings.catalogSync.needsRefresh` and outside backoff, fetches 100-item pages via `bridge("list")` and posts to `/api/catalog-sync`.
  - Registers 10 managed toasts via `useManagedToast`: `workspace-error`, `workspace-connection`, `aoc-connection-alert`, `workspace-cpp-bridge`, `workspace-other-tab`, `workspace-sandbox`, `workspace-connection-pending`, `aoc-connection-pending`, `workspace-busy`, `workspace-notice`. On a live C++ assessment with an outdated bridge, `workspace-connection` is skipped when its only issue is `bridge:cpp-version`, because `workspace-cpp-bridge` already names the version and offers "Re-check bridge" and the Settings link. During post-attempt check-in and coaching (`inReviewOrCoaching`), `workspace-busy` is suppressed via `shouldSuppressInlineBusyToast` for inline-spinner states (`"Reviewing the evidence"`, `"Talking through your reasoning"`, `"Stopping"`).
- **Shell Chrome**:
  - Topbar `.breadcrumb` is computed once (`breadcrumbSection` / `breadcrumbLeaf`): sections with nested pages read `Workspace › Section › Page` — Settings (`SETTINGS_PAGE_LABELS`), Agents (`AGENTS_TAB_LABELS`), Eval Suite (local `EVALS_TAB_LABELS`, mirroring the `PageTabs` labels in `evals-view.tsx`) and Progress (`PROGRESS_TAB_LABELS`); other sections show their label, attempts show `Assessment` / `Your session`. `.top-status` holds the `TEST MODE` tag and `<ReportProblemButton compact />`.
- **Internal Subcomponents**:
  - `Assessment`: Wraps `WorkbenchShell` (`inert={paused}`), `WorkbenchToolbar` (home button, problem title, difficulty/`TEST SESSION` badges, live timer + pause/resume button, Run tests, Submit + `AssessmentMenu`), `EditorSurface` + dynamic `CodeEditor`, optional `assistance-box`, three `WorkbenchWindowDef`s (`problem` → `ProblemDescription`, `tests` → Mantine `Tabs` for `TestCases` and `JudgeResults`, with the run count only on the dock badge (the inner `Results` tab carries no count), `help` → `JavaHelpChat`), and a blocking pause `Modal` (`zIndex={10000}`). The prepare modal and the pause card share the `.prepare-status` line: a spinner while the engine warms, and on failure an error-coloured line whose long runtime detail wraps beside a top-aligned compact "Retry".
  - `Review`: Switches between `ReflectionWorkspace` and `FocusedLearning` (`showLearning` initialized from `phase === "learn"` or `phase === "complete" && !!followup`), rendering `Findings`, then `ResearchSources` and the `AiFeedbackPrompt` together in one `.learning-summary-meta` footer row, and an optional coached `CodeEditor` (`coached-workspace`).
  - `Findings`: Renders `Demonstrated` (`strengths`) and `Focus next` (`gaps`) evidence lists.

### `components/today-view.tsx`
- **`TodayView`** (`TodayViewProps`): Stateless presentational view rendered for `{ view: "today" }`. Displays `PageHeader` with localized date chip (`now`), and a two-column `.today-grid`:
  - `.today-main`: `<ProblemPrescription>` (gated on `connection?.isSignedIn && agentStatus?.signedIn && !state?.sandboxMode`) and `<TodayRatingCard>` (hidden in `sandboxMode`).
  - `.today-side`: `Progress` summary `Panel` showing zero-padded `completedCount` ("assessments finished") and answered reflection count (both render "—" until `state` has loaded, so a pending load does not read as a real zero), with `"View progress"` button.

### `components/brand-mark.tsx`
- **`BrandMark`** (`{ size?: number }`, default 24): the logo mark, "c squared", as an inline `aria-hidden` SVG of two filled outlines in a 24×24 box (Manrope ExtraBold letters converted to paths, so no font is needed). The c uses `currentColor`; the 2 has class `brand-glyph-lit`, filled with `--mint` in `app/globals.css`.
- Rendered inside `.brand-mark` (a 36px bordered tile that sets `--text`) by the sidebar brand link in `Workspace` and by the onboarding top bar. The link, not the SVG, carries the name (`aria-label="Cue2Code home"`).
- `app/icon.svg` (the favicon) repeats the same two outlines with literal colours; change both together. `Code2` from lucide is still the icon for "code" elsewhere and is no longer the brand.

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

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Uses**: [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]], [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]], [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]], [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]], [[features/editor-and-languages|Editor and Languages]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/assessment-and-recording|Assessment and Recording]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Related Concepts**: [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]
- **Related Decisions**: [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]], [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]]
