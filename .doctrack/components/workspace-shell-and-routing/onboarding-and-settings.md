---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/welcome-onboarding.tsx
  - components/onboarding-ide-step.tsx
  - components/onboarding-ide-workbench.tsx
  - components/editor-preferences-controls.tsx
  - components/platform-walkthrough.tsx
  - lib/onboarding-ide.ts
  - lib/platform-walkthrough.ts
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
last_updated: 2026-12-29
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
summary: "Implements the 6-step first-run profile onboarding wizard (WelcomeOnboarding with live OnboardingIdeStep), the interactive PlatformWalkthrough tour, the three-stage browser extension setup screen at /extension (ExtensionSetupWizard, derived by deriveExtensionSetup), the tabbed SettingsView hub, and the ConnectionsView diagnostics panel."
---

# Onboarding and Settings

> [!abstract] At a glance
> `WelcomeOnboarding` walks new profiles through language, live editor customization, difficulty, focus preferences, optional browser extension setup, and readiness checks, while `PlatformWalkthrough` offers an interactive platform tour after setup or from the menu/Settings. `SettingsView` and `ConnectionsView` organize profile management, custom AI routing, IDE runtimes, snapshots, reports, and extension updates into tabbed panels.

## Responsibility
Implements the 6-step first-run profile onboarding wizard (`WelcomeOnboarding` + `OnboardingIdeStep` sharing `EditorPreferencesControls` with `IdeSettings`), the interactive `PlatformWalkthrough` guided tour, the three-stage browser extension setup screen at `/extension` (`ExtensionSetupWizard`, derived by `deriveExtensionSetup`), the tabbed `SettingsView` hub (`initialLocalSnapshots` prevents tab-strip pop-in while state loads), and the `ConnectionsView` service/toolchain diagnostics panel (`ConnectionLine`).

## Architecture & Key Symbols

### `components/welcome-onboarding.tsx`, `components/onboarding-ide-step.tsx` & `lib/onboarding-ide.ts`
- **`WelcomeOnboarding`** (`WelcomeOnboardingProps`): Full-screen `.onboarding-shell` wizard rendered when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`.
- **Topbar Chrome**: Displays the `cue2code` wordmark, step breadcrumbs (`ONBOARDING_STEPS`: `Language`, `Editor [Optional]`, `Difficulty`, `Preferences [Optional]`, `Extension [Optional]`, `Ready`), `<ReportProblemButton compact />`, `<ProfileSwitcher variant="pill" />`, and `"Skip setup"`, adapting width when `with-account` or `accountMenu` is set.
- **Toast Registration**: Registers `onboarding-error`, `onboarding-notice`, and `onboarding-busy` via `useManagedToast`.
- **Step State & Domain Guardrails**:
  - **Step 1 (Language)**: Two-column grid of seven cards (`ALL_LANGUAGE_IDS`) showing `profileLabel`, normalized runtime warmth (`classifyRuntimeWarmth`: `"Built-in"`, `"Warmed up"`, or `"Warms on first use"`), and entry filename.
  - **Step 2 (Editor, Optional)** (`EDITOR_STEP`): `OnboardingIdeStep` mounts the live Monaco `<DefaultWorkbench disableLsp />` (sharing `<EditorLoadingPlaceholder />` while chunk/Monaco assets load) with starter snippets across all 7 languages (`ONBOARDING_EDITOR_SNIPPETS`, reactive `renderOnboardingSnippet(language, tabSize)` when unedited, `"Reset snippet"` after edits), persisted immediately through `useEditorPreferences()` and `<EditorPreferencesControls compact />` (`components/editor-preferences-controls.tsx`, including `Editor theme`, `Dashboard theme` defaulting to `"match"`, and `Syntax highlighting`).
  - **Step 3 (Difficulty)** (`DIFFICULTY_STEP`): Selects `StartingTier` (`"foundations" | "interview-prep" | "experienced"` via `STARTING_TIER_BANDS`, defaulting to `DEFAULT_STARTING_TIER`).
  - **Step 4 (Preferences, Optional)** (`PREFERENCES_STEP`):
    - `focusDomains`: Up to 3 `DomainId`s (deselects any conflict in `mutedDomains`).
    - `maxMinutes`: Optional session cap from `TIME_CAPS` (`undefined`, `20`, `30`, `45`).
    - `mutedDomains`: `canMuteDomain(domain)` caps total muted domains at `9` and enforces that at least `4` foundational domains (`CATALOG_DIFFICULTY_FLOOR[d] === 800`) remain active for rating calibration.
  - **Step 5 (Extension, Optional)** (`EXTENSION_STEP`): Renders `ExtensionStageTrail` and `ExtensionSetupStage` from `deriveExtensionSetup(connection, aocConnection, systemsCheckConnection, localOllamaConnection)` with `useExtensionSetupWatch` and `"Skip — set up later"` / `"Check again"` controls.
  - **Step 6 (Ready)** (`READY_STEP`): Renders `<dl className="onboarding-summary">` with `"Edit"` buttons per row (including `"Editor"` via `summarizeEditorPreferences` and `ExtensionSetup.summary`), an AI runtime `<ConnectionLine>` with `"Sign in / refresh"`, and the `"Start a quick guided tour after setup"` switch.
- **Persistence**: `finishOnboarding("finish" | "skip")` posts `{ action: "set-onboarding", startingTier, language, preferences?, welcomeDismissed: true }` to `/api/ratings` and invokes `onComplete(language, { startTour })`.

### `components/platform-walkthrough.tsx` & `lib/platform-walkthrough.ts`
- **`getWalkthroughSteps({ showAiSettings, showEvalSuite, isSignedIn })`**: Builds 7–8 tour steps (`welcome`, `today`, `progress`, `puzzles`, `web-ide`, optional `agents`, `settings`, `ready`) anchored to sidebar and `TodayView` `[data-tour]` targets.
- **`PlatformWalkthrough`**: Renders a spotlight + viewport-clamped popover (`computeWalkthroughPopoverPosition`) tracking target geometry via synchronous step reset, `MutationObserver`, `ResizeObserver`, resize/scroll, and `Escape`/`ArrowLeft`/`ArrowRight` shortcuts, using neutral progress chrome (`--text-2`) without layout-property CSS transitions. Launchable after onboarding completion, from the sidebar `ProfileSwitcher` `"Platform tour"` item, and from `Settings → Profiles` (`ProfileSettings`).

> [!info]- Details: onboarding responsive chrome and step controls
> - `STEPS`: 1 `Language`, 2 `Difficulty`, 3 `Preferences`, 4 `Extension`, 5 `Ready`. Completed steps are clickable; breadcrumbs collapse to `"Step N of 5 · Label"` at `1240px` (or `1360px` with `with-account`). `accountMenu` places host entries in the pill menu and omits `with-account`.
> - Language cards collapse to one column below `520px` and show no description line.
> - Step 4 runs `useExtensionSetupWatch` only while active and demotes the advance button to secondary until extension setup completes. Step 5 omits a separate LeetCode row since Extension covers it.

### `lib/extension-setup.ts`
- **`deriveExtensionSetup(leetcode, aoc?, systemsCheck?, localOllama?)`** -> `ExtensionSetup`: Pure function over [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]], [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]], `lib/systemscheck-bridge.ts`, and `lib/local-ollama-bridge.ts` without storing state.
  - `presence`: `"checking" | "missing" | "unsupported" | "blocked" | "detected"`. `latestAnswer` selects the probe with newer `checkedAt` so stale site answers cannot mask removed extensions.
  - `sites`: `ExtensionSiteSetup` per `ExtensionSiteId` (`"leetcode" | "aoc" | "systemscheck" | "ollama"`) carrying `access` (`"unknown" | "needed" | "outdated" | "granted"`), `session` (`"unknown" | "signed-out" | "signed-in" | "attention"`), `requiresSignIn`, `accessLine`, `sessionLine`, and `signInLabel`.
  - `EXTENSION_ACCESS_GROUPS` orders the access stage: Coding practice (LeetCode), then Puzzle sites and Local AI & agents, both tagged Optional. A site without access uses the neutral `"off"` tone, never `"warn"`.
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
- **IDE**: Editor preferences (`components/ide-settings.tsx` using `EditorPreferencesControls`), demo exercise, and **Editor languages** separating persistent offline installation (`OfflineAssetManager` + `classifyRuntimeInstall` with an initial `"checking"` state while Cache Storage queries settle) from per-tab memory warmth (`classifyRuntimeWarmth` in `lib/runtime-status.ts`); Web IDE launches directly from the main sidebar.
- **Connections**: Browser extension status, extension setup link, and LeetCode, Advent of Code, Systems Check, and Local Ollama bridge status and sign-in actions.
- **Problem library**: Hosts `ProblemCatalog` (`/settings/library`, aliasing `/catalog`) as an opt-in diagnostics catalog rather than primary navigation.
- **Data & snapshots**: Shown when workspace state or `Workspace.initialLocalSnapshots` advertises snapshot support (redirecting to Profiles otherwise); `DataManagement` reserves `<LoadingRows>` on initial shelf reads and **Reports** (`ReviewFlags`) shows `<LoadingRows>` while lists or details fetch.

> [!info]- Details: kept-mounted AI subviews
> - In custom mode, both Models (`"Configure models"`) and Providers (`"Manage connections"`) remain mounted with the inactive panel `hidden` so unsaved edits survive switching views.

## Relationships

Managed AI mode hides the agent roster, learning team and AI connector controls. Practice language, browser connections and the demo exercise remain accessible. Selecting custom mode restores model and connector configuration.

Supplying `Workspace.accountSettings` enables the Account tab, its deep link and the account shortcut in the existing onboarding header. Supplying `Workspace.accountMenu` (menu entries such as an account link and sign-out) adds them to the end of the sidebar's profile menu and to the onboarding pill's menu. Only the active settings panel mounts.

When a host reports an AI allowance, Settings › AI shows a "Usage" row under "AI mode": one line per meter with a bar and "used of limit", then the reset time (`AiAllowanceDetails`). See [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]].

Presentation follows [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]; the choices made for these tabs are in [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]. Extension setup, its three stages and the alternatives rejected are in [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]].
