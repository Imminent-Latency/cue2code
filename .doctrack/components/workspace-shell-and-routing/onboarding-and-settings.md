---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/welcome-onboarding.tsx
  - components/settings-view.tsx
  - components/connections-view.tsx
  - components/profile-settings.tsx
  - components/ide-settings.tsx
  - lib/runtime-status.ts
  - components/ai-connections.tsx
  - components/extension-setup.tsx
  - components/extension-update.tsx
  - lib/extension-updates.ts
  - lib/extension-setup.ts
last_updated: 2026-12-15
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
depends_on:
  - "[[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]"
  - "[[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Onboarding and Settings"
summary: "Implements the 5-step first-run profile onboarding wizard (WelcomeOnboarding), the three-stage browser extension setup screen at /extension (ExtensionSetupWizard, derived by deriveExtensionSetup), the tabbed SettingsView hub for profile, AI, IDE and connection preferences, and the ConnectionsView service/toolchain diagnostics panel (ConnectionLine)."
---

# Onboarding and Settings

> [!abstract] At a glance
> `WelcomeOnboarding` walks new profiles through language, difficulty, focus preferences, optional browser extension setup, and readiness checks, while `/extension` runs `ExtensionSetupWizard` over live bridge state. `SettingsView` and `ConnectionsView` organize profile management, custom AI routing, IDE runtimes, and extension updates into tabbed panels.

## Responsibility
Implements the 5-step first-run profile onboarding wizard (`WelcomeOnboarding`), the three-stage browser extension setup screen at `/extension` (`ExtensionSetupWizard`, derived by `deriveExtensionSetup`), the tabbed `SettingsView` hub for profile, AI, IDE and connection preferences, and the `ConnectionsView` service/toolchain diagnostics panel (`ConnectionLine`).

## Architecture & Key Symbols

### `components/welcome-onboarding.tsx`
- **`WelcomeOnboarding`** (`WelcomeOnboardingProps`): Full-screen `.onboarding-shell` wizard rendered when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`.
- **Topbar Chrome**: Displays the `cue2code` wordmark, step breadcrumbs (`STEPS`), `<ReportProblemButton compact />`, `<ProfileSwitcher variant="pill" />`, and `"Skip setup"`, adapting width when `with-account` or `accountMenu` is set.
- **Toast Registration**: Registers `onboarding-error`, `onboarding-notice`, and `onboarding-busy` via `useManagedToast`.
- **Step State & Domain Guardrails**:
  - **Step 1 (Language)**: Two-column grid of six cards (`ALL_LANGUAGE_IDS`) showing `profileLabel`, normalized runtime warmth (`classifyRuntimeWarmth`: `"Built-in"`, `"Warmed up"`, or `"Warms on first use"`), and entry filename.
  - **Step 2 (Difficulty)**: Selects `StartingTier` (`"foundations" | "interview-prep" | "experienced"` via `STARTING_TIER_BANDS`, defaulting to `DEFAULT_STARTING_TIER`).
  - **Step 3 (Preferences, Optional)**:
    - `focusDomains`: Up to 3 `DomainId`s (deselects any conflict in `mutedDomains`).
    - `maxMinutes`: Optional session cap from `TIME_CAPS` (`undefined`, `20`, `30`, `45`).
    - `mutedDomains`: `canMuteDomain(domain)` caps total muted domains at `9` and enforces that at least `4` foundational domains (`CATALOG_DIFFICULTY_FLOOR[d] === 800`) remain active for rating calibration.
  - **Step 4 (Extension, Optional)** (`EXTENSION_STEP`): Renders `ExtensionStageTrail` and `ExtensionSetupStage` from `deriveExtensionSetup(connection, aocConnection)` with `useExtensionSetupWatch` and `"Skip — set up later"` / `"Check again"` controls.
  - **Step 5 (Ready)** (`READY_STEP`): Renders `<dl className="onboarding-summary">` with `"Edit"` buttons per row (`ExtensionSetup.summary`) plus an AI runtime `<ConnectionLine>` with `"Sign in / refresh"`.
- **Persistence**: `finishOnboarding("finish" | "skip")` posts `{ action: "set-onboarding", startingTier, language, preferences?, welcomeDismissed: true }` to `/api/ratings` and invokes `onComplete(language)`.

> [!info]- Details: onboarding responsive chrome and step controls
> - `STEPS`: 1 `Language`, 2 `Difficulty`, 3 `Preferences`, 4 `Extension`, 5 `Ready`. Completed steps are clickable; breadcrumbs collapse to `"Step N of 5 · Label"` at `1240px` (or `1360px` with `with-account`). `accountMenu` places host entries in the pill menu and omits `with-account`.
> - Language cards collapse to one column below `520px` and show no description line.
> - Step 4 runs `useExtensionSetupWatch` only while active and demotes the advance button to secondary until extension setup completes. Step 5 omits a separate LeetCode row since Extension covers it.

### `lib/extension-setup.ts`
- **`deriveExtensionSetup(leetcode, aoc?, systemsCheck?, localOllama?)`** -> `ExtensionSetup`: Pure function over [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]], [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]], `lib/systemscheck-bridge.ts`, and `lib/local-ollama-bridge.ts` without storing state.
  - `presence`: `"checking" | "missing" | "unsupported" | "blocked" | "detected"`. `latestAnswer` selects the probe with newer `checkedAt` so stale site answers cannot mask removed extensions.
  - `sites`: `ExtensionSiteSetup` per `ExtensionSiteId` (`"leetcode" | "aoc" | "systemscheck" | "ollama"`) carrying `access` (`"unknown" | "needed" | "outdated" | "granted"`), `session` (`"unknown" | "signed-out" | "signed-in" | "attention"`), `requiresSignIn`, `accessLine`, `sessionLine`, and `signInLabel`.
  - `done` (`EXTENSION_SETUP_STAGES`: `install`, `access`, `signin`): Tracks extension response, site permission, and signed-in state, computing `stage`, `complete`, and `summary`.
- **`furthestOpenStage(setup)`** & **`sitesAwaitingAccess(setup)`**: Expose furthest unlocked stage and sites still needing permission checks.
- **`chromeWebStoreUrl(id)`**, `EXTENSION_RELEASES_URL`, and `EXTENSION_NAME` (`"Cue2Code Bridge"`): Publish store/release URLs and display name.

### `components/extension-setup.tsx`
- **`ExtensionSetupWizard`** (`ExtensionSetupWizardProps`): Renders `/extension` inside `.onboarding-shell.extension-setup-shell` with step chips, optional `initialStage`, `ExtensionSetupStage`, `"Check again"`, `"Continue"`, and `"Done"`.
- **`ExtensionSetupStage`**: Shows browser selector when installation is needed or unsupported (`“Install in another browser”` for installed users, hydrating desktop default). On the `signin` stage, filters to sites whose extension access is validated (`access === "granted"`) and shows `"Add more"` (jumping to the Site access stage) when other connectors remain unallowed.
- **`ExtensionInstallInstructions`**: Shows browser store buttons and manual steps, including Firefox AMO lookup and `about:debugging`.
- **`ExtensionStageTrail`**: Compact three-item trail rendered inside welcome onboarding Step 4.
- **`useExtensionSetupWatch(setup, onBackgroundCheck, enabled?)`**: Polls `onBackgroundCheck(site)` every `3000ms` while visible for `sitesAwaitingAccess(setup)`, stopping per site once access is granted.

> [!info]- Details: wizard props and responsive chips
> - Props: `setup`, `busy`, `onCheck`, `onBackgroundCheck`, `onSignIn`, `onClose`. Displays `chosen ?? furthestOpenStage(setup)` (`chosen` holds the step if the user goes back), collapsing step chips to `"Step N of 3 · Label"` at `960px` with `<ReportProblemButton compact />` and `"Close"`, plus Back and waiting hint controls in the footer.

### Extension updates

`ExtensionUpdateStatus` appears in Settings → Connections and the Install stage after an extension reports its version. `checkExtensionUpdate` checks Chromium's updater, Mozilla's public listing for Firefox store installs, or published GitHub release assets (`lib/extension-updates.ts`, `components/extension-update.tsx`), excluding drafts, prereleases, and missing assets.

### `components/connections-view.tsx`
- **`ConnectionsView`** (`ConnectionsViewProps`, optional `onOpenExtensionSetup`): Renders `"Browser extension"` (`"Open extension setup"`), only the site/local-model cards whose extension access is validated (`access === "granted"`), and an `"Add more"` footer prompting the extension Site access stage when remaining connectors are not yet allowed.

> [!info]- Details: unreachable bridge consolidation
> - While the extension is unreachable, the header card offers `"Open extension setup"` (filled until detected) and `"Check again"`, while site cards show `"Cue2Code Bridge required"` with no buttons; site buttons fill only when opening sign-in.

### `components/settings-view.tsx`
Settings opens on Profiles (also handling legacy General URLs) using the workspace router (`keepMounted` false per tab).
- **Profiles**: Active practice language and `ProfileSwitcher variant="settings"` card for profile creation, renaming, switching, and confirmed deletion.
- **Account**: Rendered when host supplies `accountSettings`.
- **AI**: `AiSettingsSections` (`components/ai-connections.tsx`) switches between **Models** (`AgentSettings`) and **Providers** (`AiConnections`) in custom mode via `SectionSwitch` and `aiSettingsSection`.
- **IDE**: Editor preferences (`components/ide-settings.tsx`), demo exercise, and **Editor languages** separating persistent offline installation (`OfflineAssetManager` + `classifyRuntimeInstall`) from per-tab memory warmth (`classifyRuntimeWarmth` in `lib/runtime-status.ts`); Web IDE now launches directly from the main sidebar.
- **Connections**: Browser extension status, extension setup link, and LeetCode, Advent of Code, Systems Check, and Local Ollama bridge status and sign-in actions.
- **Problem library**: Hosts `ProblemCatalog` (`/settings/library`, aliasing `/catalog`) as an opt-in diagnostics catalog rather than primary navigation.
- **Data & snapshots**: Shown when workspace state advertises snapshot support (redirecting to Profiles otherwise); **Reports** remains independently available.

> [!info]- Details: kept-mounted AI subviews
> - In custom mode, both Models (`"Configure models"`) and Providers (`"Manage connections"`) remain mounted with the inactive panel `hidden` so unsaved edits survive switching views.

## Relationships

Managed AI mode hides the agent roster, learning team and AI connector controls. Practice language, browser connections and the demo exercise remain accessible. Selecting custom mode restores model and connector configuration.

Supplying `Workspace.accountSettings` enables the Account tab, its deep link and the account shortcut in the existing onboarding header. Supplying `Workspace.accountMenu` (menu entries such as an account link and sign-out) adds them to the end of the sidebar's profile menu and to the onboarding pill's menu. Only the active settings panel mounts.

When a host reports an AI allowance, Settings › AI shows a "Usage" row under "AI mode": one line per meter with a bar and "used of limit", then the reset time (`AiAllowanceDetails`). See [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]].

Presentation follows [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]; the choices made for these tabs are in [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]. Extension setup, its three stages and the alternatives rejected are in [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]].
