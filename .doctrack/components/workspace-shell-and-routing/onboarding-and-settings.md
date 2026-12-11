---
feature: workspace-shell-and-routing
type: component
files:
  - components/welcome-onboarding.tsx
  - components/settings-view.tsx
  - components/connections-view.tsx
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Onboarding and Settings

## Responsibility
Implements the 4-step first-run profile onboarding wizard (`WelcomeOnboarding`), the tabbed `SettingsView` hub (`General`, `Connections`, `Data & snapshots`), and the `ConnectionsView` service/toolchain diagnostics panel (`ConnectionLine`).

## Architecture & Key Symbols

### `components/welcome-onboarding.tsx`
- **`WelcomeOnboarding`** (`WelcomeOnboardingProps`): Full-screen `.onboarding-shell` wizard shown by `Workspace` when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`.
- **Topbar Chrome**: Displays the `cue2code` wordmark (no logo tile), interactive step breadcrumb (`STEPS`: 1 `Language`, 2 `Difficulty`, 3 `Preferences` [optional], 4 `Ready` — completed steps are clickable), `<ReportProblemButton compact />`, `<ProfileSwitcher variant="pill" />`, and `"Skip setup"`.
- **Toast Registration**: Registers `onboarding-error`, `onboarding-notice`, and `onboarding-busy` via `useManagedToast`.
- **Step State & Domain Guardrails**:
  - **Step 1 (Language)**: Six cards (`ALL_LANGUAGE_IDS`) in a two-column grid (one column only below 520px); each card's title is the language's `profileLabel` (version or edition) and its footer shows the live engine state (`engineStatuses`, falling back to `javaStatus` / `cppStatus`) and the entry filename. There is no separate description line.
  - **Step 2 (Difficulty)**: Selects `StartingTier` (`"foundations" | "interview-prep" | "experienced"` via `STARTING_TIER_BANDS`, defaulting to `DEFAULT_STARTING_TIER`).
  - **Step 3 (Preferences, Optional)**:
    - `focusDomains`: Up to 3 `DomainId`s (deselects any conflict in `mutedDomains`).
    - `maxMinutes`: Optional session cap from `TIME_CAPS` (`undefined`, `20`, `30`, `45`).
    - `mutedDomains`: `canMuteDomain(domain)` caps total muted domains at `9` and enforces that at least `4` foundational domains (`CATALOG_DIFFICULTY_FLOOR[d] === 800`) remain active for rating calibration.
  - **Step 4 (Ready)**: Renders `<dl className="onboarding-summary">` with per-row `"Edit"` buttons jumping back to steps `1..3`, plus inline LeetCode and AI runtime `<ConnectionLine>` rows with action/recheck buttons.
- **Persistence**: `finishOnboarding("finish" | "skip")` posts `{ action: "set-onboarding", startingTier, language, preferences?, welcomeDismissed: true }` to `/api/ratings` and invokes `onComplete(language)`.

### `components/settings-view.tsx`
- **Types & Constants**: `SettingsPage` uses `SettingsPageId`. The labels are General, Connections, Data & snapshots, and Reports.
- **`SettingsView`**: Pure shell around `<PageHeader title="Settings" />` and `<PageTabs>` (`PageTabPanel` per section; only the active section is mounted since `PageTabs` uses `keepMounted={false}`). Receives pre-built `pages` from `Workspace` (`AgentSettings`, `ConnectionsView`, `DataManagement`, `ReviewFlags`).

### `components/connections-view.tsx`
- The Extension setup disclosure guides users through Load unpacked, the bridge permission page, and checking the session in the same browser. See [[guides/setup|Setup]].
- **`ConnectionsView`** (`ConnectionsViewProps`): Pure `.connections-page` view displaying status cards (`Panel.connection-card`) for:
  1. **LeetCode** (`BridgeConnection`): Status line, primary connect/verify action, `"Check status"`, and an "Extension setup" `<details className="connection-setup">` auto-expanded when `kind` is `"extension-missing" | "permissions-missing" | "untrusted-origin"` (not `unsupported-browser`: the status already says which browser to use, and the setup steps do not help there).
  2. **Advent of Code 2026** (`AocConnection`, optional): Status line + login/recheck actions. When both bridges report the same browser-level failure (`sharedBridgeIssue`: `unsupported-browser` or `untrusted-origin`, bridge unreachable), the AoC card shows a single "Waiting on the browser bridge (see LeetCode)" line with no actions, and the LeetCode action re-checks both bridges.
  3. **AI learning team** (`agentStatus`): Renders per-provider `<ConnectionLine>` rows (`agentStatus.providers`, including `Expected: …` quality/speed summaries when provided by `/api/agent`) or fallback runtime line, plus `"Refresh runtimes"` / `"Sign in with ChatGPT"` and `"Choose models"` navigation.
  4. **Custom OpenAI-Compatible Providers**: Embeds `<OpenAiProvidersCard onProvidersChanged={onRefreshRuntimes} />`.
  5. **Editor languages** (`.runtime-card`): one card for all six languages. Its status line reads "N of 6 languages ready" (warn tone with the failing states when any language reports an error) and its action "Warm up all" calls `onWarmJava`, `onWarmCpp` and `onWarmEngine` for Python, JavaScript, TypeScript and Rust. Below it a `.connection-runtime-list` has one `.connection-runtime-row` per language (state icon, name, state, one-line detail truncated with a `title`, and a compact per-language "Warm up" button, hidden while the language is ready or already warming). Java uses `javaStatus`/`javaDetail` with `JAVA_ERROR_RE`, C++ uses `cppStatus`/`cppDetail`, the other four use `engineStatuses` with `ENGINE_READY_STATES`/`ENGINE_ERROR_RE`. An "About these runtimes" disclosure (`.connection-runtime-about`) holds the per-runtime explanations and the Third-Party Runtime Notices link.
  6. **Local demo exercise**: Launches the offline demo assessment (`onOpenDemo`).
- **Layout**: Wide (>1240px) cards share subgrid tracks (icon · main · status · actions); a card's buttons stack at one width in the shared action column, and status notes indent to the status-line text column. Empty action areas are hidden.
- **`ConnectionLine`**: Exported reusable status row (`ok`, `tone?: "ok" | "warn" | "pending"`, `label`, `detail`, `expected?: string`) shared between `ConnectionsView` and `WelcomeOnboarding`.

## Internal Logic

```mermaid
flowchart TD
    WS[workspace-controller] -->|showOnboarding| ONB[WelcomeOnboarding 4-Step Wizard]
    ONB -->|POST /api/ratings| WS
    WS -->|view = settings| SET[SettingsView]
    SET -->|general| GEN[AgentSettings]
    SET -->|connections| CONN[ConnectionsView]
    SET -->|data| DATA[DataManagement]
    ONB --> CL[ConnectionLine]
    CONN --> CL
```

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Used by**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]
- **Uses**: [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]], [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]
- **Depends on**: [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]], [[features/storage-and-profiles|Storage and Profiles]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/editor-and-languages|Editor and Languages]]

Managed AI mode hides the agent roster, learning team and AI connector controls. Practice language, browser connections and the demo exercise remain accessible. Selecting custom mode restores model and connector configuration.

Supplying `Workspace.accountSettings` enables the Account tab, its deep link and the account shortcut in the existing onboarding header. Only the active settings panel mounts.
