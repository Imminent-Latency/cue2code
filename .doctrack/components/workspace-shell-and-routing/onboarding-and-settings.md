---
feature: workspace-shell-and-routing
type: component
files:
  - components/welcome-onboarding.tsx
  - components/settings-view.tsx
  - components/connections-view.tsx
  - components/profile-settings.tsx
  - components/ide-settings.tsx
  - components/ai-connections.tsx
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
---

# Onboarding and Settings

## Responsibility
Implements the 4-step first-run profile onboarding wizard (`WelcomeOnboarding`), the tabbed `SettingsView` hub for profile, AI, IDE and connection preferences, and the `ConnectionsView` service/toolchain diagnostics panel (`ConnectionLine`).

## Architecture & Key Symbols

### `components/welcome-onboarding.tsx`
- **`WelcomeOnboarding`** (`WelcomeOnboardingProps`): Full-screen `.onboarding-shell` wizard shown by `Workspace` when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`.
- **Topbar Chrome**: Displays the `cue2code` wordmark (no logo tile), interactive step breadcrumb (`STEPS`: 1 `Language`, 2 `Difficulty`, 3 `Preferences` [optional], 4 `Ready` — completed steps are clickable; it collapses to "Step N of 4 · Label" at 960px and below, or at 1180px and below when the host's account link is shown and the header carries `with-account`), `<ReportProblemButton compact />`, `<ProfileSwitcher variant="pill" />`, and `"Skip setup"`. When the host supplies `accountMenu`, the pill's menu carries those entries and the separate account link (and `with-account`) is left out.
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
Settings opens on Profiles. The former General URL also opens this tab. Tabs use the existing workspace router and mount only the selected panel.

- **Profiles** holds the active practice language and, when the registry permits it, profile creation, switching, renaming and confirmed deletion. Profile management is one card (`ProfileSwitcher variant="settings"`): a first row with the title, one line of help and "New profile", then a row per profile.
- **Account** is available when the host supplies account controls.
- **AI** holds the AI mode, managed fallback, model settings, learning team and provider connectors. The last three are available in custom mode. `AiSettingsSections` (`components/ai-connections.tsx`) shows them as two views behind a level-3 `SectionSwitch`: **Models** (`AgentSettings`) and **Providers** (`AiConnections`). The switch appears only when the providers view is supplied (custom mode). Both views stay mounted and the inactive one is `hidden`, so unsaved model edits survive a switch. The selected view is `aiSettingsSection` in `Workspace` (local state, not in the URL); "Manage connections" opens Providers and "Configure models" opens Models.
- **IDE** holds the standalone IDE link, the demo exercise and language runtime checks.
- **Connections** shows LeetCode and Advent of Code bridge status, permissions and optional sign-in actions. Bridge setup appears inline on the relevant site pages.
- **Data & snapshots** appears when the workspace state advertises the local snapshot capability. Opening its saved URL with snapshots disabled returns the user to Profiles. **Reports** remains available independently.

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Used by**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]
- **Uses**: [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]], [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]
- **Depends on**: [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]], [[features/storage-and-profiles|Storage and Profiles]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/editor-and-languages|Editor and Languages]]

Managed AI mode hides the agent roster, learning team and AI connector controls. Practice language, browser connections and the demo exercise remain accessible. Selecting custom mode restores model and connector configuration.

Supplying `Workspace.accountSettings` enables the Account tab, its deep link and the account shortcut in the existing onboarding header. Supplying `Workspace.accountMenu` (menu entries such as an account link and sign-out) adds them to the end of the sidebar's profile menu and to the onboarding pill's menu. Only the active settings panel mounts.

When a host reports an AI allowance, Settings › AI shows a "Usage" row under "AI mode": one line per meter with a bar and "used of limit", then the reset time (`AiAllowanceDetails`). See [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]].

Presentation follows [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]; the choices made for these tabs are in [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]].
