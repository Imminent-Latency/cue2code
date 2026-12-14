---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/welcome-onboarding.tsx
  - components/settings-view.tsx
  - components/connections-view.tsx
  - components/profile-settings.tsx
  - components/ide-settings.tsx
  - components/ai-connections.tsx
  - components/extension-setup.tsx
  - components/extension-update.tsx
  - lib/extension-updates.ts
  - lib/extension-setup.ts
last_updated: 2026-12-14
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

## Responsibility
Implements the 5-step first-run profile onboarding wizard (`WelcomeOnboarding`), the three-stage browser extension setup screen at `/extension` (`ExtensionSetupWizard`, derived by `deriveExtensionSetup`), the tabbed `SettingsView` hub for profile, AI, IDE and connection preferences, and the `ConnectionsView` service/toolchain diagnostics panel (`ConnectionLine`).

## Architecture & Key Symbols

### `components/welcome-onboarding.tsx`
- **`WelcomeOnboarding`** (`WelcomeOnboardingProps`): Full-screen `.onboarding-shell` wizard shown by `Workspace` when `!state.sandboxMode && state.ratings?.onboarding?.showWelcomePicker && view !== "attempt" && !deepLinked`.
- **Topbar Chrome**: Displays the `cue2code` wordmark (no logo tile), interactive step breadcrumb (`STEPS`: 1 `Language`, 2 `Difficulty`, 3 `Preferences` [optional], 4 `Extension` [optional], 5 `Ready` — completed steps are clickable; it collapses to "Step N of 5 · Label" at 1240px and below, or at 1360px and below when the host's account link is shown and the header carries `with-account`), `<ReportProblemButton compact />`, `<ProfileSwitcher variant="pill" />`, and `"Skip setup"`. When the host supplies `accountMenu`, the pill's menu carries those entries and the separate account link (and `with-account`) is left out.
- **Toast Registration**: Registers `onboarding-error`, `onboarding-notice`, and `onboarding-busy` via `useManagedToast`.
- **Step State & Domain Guardrails**:
  - **Step 1 (Language)**: Six cards (`ALL_LANGUAGE_IDS`) in a two-column grid (one column only below 520px); each card's title is the language's `profileLabel` (version or edition) and its footer shows the live engine state (`engineStatuses`, falling back to `javaStatus` / `cppStatus`) and the entry filename. There is no separate description line.
  - **Step 2 (Difficulty)**: Selects `StartingTier` (`"foundations" | "interview-prep" | "experienced"` via `STARTING_TIER_BANDS`, defaulting to `DEFAULT_STARTING_TIER`).
  - **Step 3 (Preferences, Optional)**:
    - `focusDomains`: Up to 3 `DomainId`s (deselects any conflict in `mutedDomains`).
    - `maxMinutes`: Optional session cap from `TIME_CAPS` (`undefined`, `20`, `30`, `45`).
    - `mutedDomains`: `canMuteDomain(domain)` caps total muted domains at `9` and enforces that at least `4` foundational domains (`CATALOG_DIFFICULTY_FLOOR[d] === 800`) remain active for rating calibration.
  - **Step 4 (Extension, Optional)** (`EXTENSION_STEP`): Shows the current extension setup stage inside the step: `ExtensionStageTrail`, the stage title and `ExtensionSetupStage`, from `deriveExtensionSetup(connection, aocConnection)`. `useExtensionSetupWatch` runs only while this step is open. The footer adds "Check again"; the advance button is secondary until the setup is complete and reads "Skip — set up later" until the extension is detected.
  - **Step 5 (Ready)** (`READY_STEP`): Renders `<dl className="onboarding-summary">` with per-row `"Edit"` buttons jumping back to steps `1..4` (the Extension row shows `ExtensionSetup.summary`), plus an inline AI runtime `<ConnectionLine>` row, with a "Sign in / refresh" button while the runtime is not signed in. The extension is covered by the summary row, so this block no longer carries a LeetCode row.
- **Persistence**: `finishOnboarding("finish" | "skip")` posts `{ action: "set-onboarding", startingTier, language, preferences?, welcomeDismissed: true }` to `/api/ratings` and invokes `onComplete(language)`.

### `lib/extension-setup.ts`
- **`deriveExtensionSetup(leetcode, aoc?)`** → `ExtensionSetup`: pure function over the two bridge probes ([[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]], [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]]). Nothing is stored.
  - `presence`: `"checking" | "missing" | "unsupported" | "blocked" | "detected"`. `latestAnswer` picks the probe with the newer `checkedAt`, so a stale answer from the other site cannot keep a removed extension on "connected"; a probe still `"checking"` decides nothing.
  - `sites`: one `ExtensionSiteSetup` per `ExtensionSiteId` (`"leetcode" | "aoc"`) with `access` (`"unknown" | "needed" | "outdated" | "granted"`), `session` (`"unknown" | "signed-out" | "signed-in" | "attention"`), an `accessLine`, a `sessionLine` and, when signed out, a `signInLabel`.
  - `done` per stage (`EXTENSION_SETUP_STAGES`: `install`, `access`, `signin`): Install when the extension answers; Site access when at least one site is allowed; Sign in when every allowed site is signed in. `stage` is the first stage not done, `complete` is all three, `summary` is the one-line state used by the onboarding's Ready step.
- **`furthestOpenStage(setup)`**: index of the furthest stage the user may open. **`sitesAwaitingAccess(setup)`**: the sites the watch still asks about (none in an unsupported browser).
- **`chromeWebStoreUrl(id)`**, `EXTENSION_RELEASES_URL` (where the packaged extension is published) and `EXTENSION_NAME` (`"Cue2Code Bridge"`).

### `components/extension-setup.tsx`
- **`ExtensionSetupWizard`** (`ExtensionSetupWizardProps`: `setup`, `busy`, `onCheck`, `onBackgroundCheck`, `onSignIn`, `onClose`): the `/extension` screen, rendered by `Workspace` in place of the shell. `.onboarding-shell.extension-setup-shell` with the wordmark, three step chips (collapsing to "Step N of 3 · Label" at 960px and below), `<ReportProblemButton compact />` and "Close". It shows `chosen ?? furthestOpenStage(setup)`: `chosen` is `null` while the screen follows progress and holds an index after the user steps back. Footer: Back, a waiting hint, "Check again", then "Continue" (disabled until the stage is done) or "Done" (filled only when the setup is complete).
- **`ExtensionSetupStage`** shows the browser selector when installation is needed or the current browser is unsupported. An installed user can open it with “Install in another browser”. It defaults to a recognized desktop browser after hydration. An explicit selection changes the instructions while live probes still target the current browser.
- **`ExtensionInstallInstructions`** shows the browser’s store button and manual steps. Firefox looks up its public listing and offers temporary loading through `about:debugging`.
- **`ExtensionStageTrail`**: the compact three-item trail used inside the onboarding step.
- **`useExtensionSetupWatch(setup, onBackgroundCheck, enabled?)`**: every `3000ms`, while the tab is visible, calls `onBackgroundCheck(site)` for each site in `sitesAwaitingAccess(setup)`. The probe stops at the permission check, so the watch reaches the extension only, and it ends for a site once access is granted.

### Extension updates

`ExtensionUpdateStatus` appears in Settings → Connections and the Install stage after an extension reports its version. `checkExtensionUpdate` uses the installed channel: Chromium’s updater on request, Mozilla’s public listing for Firefox store installs, and published GitHub release assets for manual installs. Drafts, prereleases, and releases without the matching file are excluded. A missing release or unavailable store check results in update guidance. Older Chromium builds use the deterministic unpacked ID when install metadata is unavailable. Firefox installation offers the public AMO listing when discoverable and otherwise shows temporary testing steps.

### `components/connections-view.tsx`
- **`ConnectionsView`** (`ConnectionsViewProps`, optional `onOpenExtensionSetup`): the first card is "Browser extension" with the install status, "Open extension setup" (filled until the extension is detected) and, while the extension is not reachable, "Check again" for both sites. While it is not reachable the LeetCode and Advent of Code cards show "Cue2Code Bridge required" and no buttons, so the message appears once. A site's button is filled only when it opens a sign-in.

### `components/settings-view.tsx`
Settings opens on Profiles. The former General URL also opens this tab. Tabs use the existing workspace router and mount only the selected panel.

- **Profiles** holds the active practice language and, when the registry permits it, profile creation, switching, renaming and confirmed deletion. Profile management is one card (`ProfileSwitcher variant="settings"`): a first row with the title, one line of help and "New profile", then a row per profile.
- **Account** is available when the host supplies account controls.
- **AI** holds the AI mode, managed fallback, model settings, learning team and provider connectors. The last three are available in custom mode. `AiSettingsSections` (`components/ai-connections.tsx`) shows them as two views behind a level-3 `SectionSwitch`: **Models** (`AgentSettings`) and **Providers** (`AiConnections`). The switch appears only when the providers view is supplied (custom mode). Both views stay mounted and the inactive one is `hidden`, so unsaved model edits survive a switch. The selected view is `aiSettingsSection` in `Workspace` (local state, not in the URL); "Manage connections" opens Providers and "Configure models" opens Models.
- **IDE** holds the standalone IDE link, the demo exercise and language runtime checks.
- **Connections** shows the browser extension's status with a link to extension setup, then LeetCode and Advent of Code bridge status, permissions and optional sign-in actions.
- **Data & snapshots** appears when the workspace state advertises the local snapshot capability. Opening its saved URL with snapshots disabled returns the user to Profiles. **Reports** remains available independently.

## Relationships

Managed AI mode hides the agent roster, learning team and AI connector controls. Practice language, browser connections and the demo exercise remain accessible. Selecting custom mode restores model and connector configuration.

Supplying `Workspace.accountSettings` enables the Account tab, its deep link and the account shortcut in the existing onboarding header. Supplying `Workspace.accountMenu` (menu entries such as an account link and sign-out) adds them to the end of the sidebar's profile menu and to the onboarding pill's menu. Only the active settings panel mounts.

When a host reports an AI allowance, Settings › AI shows a "Usage" row under "AI mode": one line per meter with a bar and "used of limit", then the reset time (`AiAllowanceDetails`). See [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]].

Presentation follows [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]; the choices made for these tabs are in [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]. Extension setup, its three stages and the alternatives rejected are in [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]].
