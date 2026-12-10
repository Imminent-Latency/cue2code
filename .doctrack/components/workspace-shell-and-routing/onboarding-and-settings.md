---
feature: workspace-shell-and-routing
type: component
files:
  - components/welcome-onboarding.tsx
  - components/settings-view.tsx
  - components/connections-view.tsx
last_updated: 2026-12-09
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
- **Topbar Chrome**: Displays brand mark, interactive step breadcrumb (`STEPS`: 1 `Language`, 2 `Difficulty`, 3 `Preferences` [optional], 4 `Ready` — completed steps are clickable), `<ReportProblemButton compact />`, `<ProfileSwitcher variant="pill" />`, and `"Skip setup"`.
- **Toast Registration**: Registers `onboarding-error`, `onboarding-notice`, and `onboarding-busy` via `useManagedToast`.
- **Step State & Domain Guardrails**:
  - **Step 1 (Language)**: Selects `"java"` or `"cpp"`, showing live `javaStatus` / `cppStatus` and entry filename.
  - **Step 2 (Difficulty)**: Selects `StartingTier` (`"foundations" | "interview-prep" | "experienced"` via `STARTING_TIER_BANDS`, defaulting to `DEFAULT_STARTING_TIER`).
  - **Step 3 (Preferences, Optional)**:
    - `focusDomains`: Up to 3 `DomainId`s (deselects any conflict in `mutedDomains`).
    - `maxMinutes`: Optional session cap from `TIME_CAPS` (`undefined`, `20`, `30`, `45`).
    - `mutedDomains`: `canMuteDomain(domain)` caps total muted domains at `9` and enforces that at least `4` foundational domains (`CATALOG_DIFFICULTY_FLOOR[d] === 800`) remain active for rating calibration.
  - **Step 4 (Ready)**: Renders `<dl className="onboarding-summary">` with per-row `"Edit"` buttons jumping back to steps `1..3`, plus inline LeetCode and AI runtime `<ConnectionLine>` rows with action/recheck buttons.
- **Persistence**: `finishOnboarding("finish" | "skip")` posts `{ action: "set-onboarding", startingTier, language, preferences?, welcomeDismissed: true }` to `/api/ratings` and invokes `onComplete(language)`.

### `components/settings-view.tsx`
- **Types & Constants**: `SettingsPage = "general" | "connections" | "data"`, `SETTINGS_PAGE_LABELS` (`General`, `Connections`, `Data & snapshots`).
- **`SettingsView`**: Pure shell around `<PageHeader title="Settings" />` and `<PageTabs>` (`PageTabPanel` per section; only the active section is mounted since `PageTabs` uses `keepMounted={false}`). Receives pre-built `pages` from `Workspace` (`AgentSettings`, `ConnectionsView`, `DataManagement`).

### `components/connections-view.tsx`
- The Extension setup disclosure guides users through Load unpacked, the bridge permission page, and checking the session in the same browser. See [[guides/setup|Setup]].
- **`ConnectionsView`** (`ConnectionsViewProps`): Pure `.connections-page` view displaying status cards (`Panel.connection-card`) for:
  1. **LeetCode** (`BridgeConnection`): Status line, primary connect/verify action, `"Check status"`, and `<details className="connection-setup">` auto-expanded when `kind` is `"extension-missing" | "permissions-missing" | "unsupported-browser" | "untrusted-origin"`.
  2. **Advent of Code 2026** (`AocConnection`, optional): Status line + login/recheck actions. When both bridges report the same browser-level failure (`sharedBridgeIssue`: `unsupported-browser` or `untrusted-origin`, bridge unreachable), the AoC card shows a single "Waiting on the browser bridge (see LeetCode)" line with no actions, and the LeetCode action re-checks both bridges.
  3. **AI learning team** (`agentStatus`): Renders per-provider `<ConnectionLine>` rows (`agentStatus.providers`) or fallback runtime line, plus `"Refresh runtimes"` / `"Sign in with ChatGPT"` and `"Choose models"` navigation.
  4. **Custom OpenAI-Compatible Providers**: Embeds `<OpenAiProvidersCard onProvidersChanged={onRefreshRuntimes} />`.
  5. **Java in your browser** (`javaStatus`) & **C++23 local toolchain** (`cppStatus`, `cppDetail`): Status lines with `"Warm up Java"` / `"Warm up C++23"` triggers.
  6. **Local demo exercise**: Launches the offline demo assessment (`onOpenDemo`).
- **Layout**: Wide (>1240px) cards share subgrid tracks (icon · main · status · actions); a card's buttons stack at one width in the shared action column, and status notes indent to the status-line text column. Empty action areas are hidden.
- **`ConnectionLine`**: Exported reusable status row (`ok`, `tone?: "ok" | "warn" | "pending"`, `label`, `detail`) shared between `ConnectionsView` and `WelcomeOnboarding`.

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
