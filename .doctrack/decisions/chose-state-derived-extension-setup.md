---
type: decision
status: accepted
date: 2026-12-12
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/leetcode-bridge-and-catalog]]"
  - "[[features/advent-of-code-workbench]]"
last_updated: 2026-12-29
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step"
summary: "Three stages, derived from the two probes. deriveExtensionSetup(leetcode, aoc?) in lib/extension-setup.ts returns the stages Install, Site access and Sign in, the status line for each, and which stage is next."
---

# Decision: Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step

> [!abstract] At a glance
> `deriveExtensionSetup(leetcode, aoc?)` computes Install, Site access, and Sign in progress directly from live bridge probes rather than storing profile flags that go stale. A dedicated `/extension` wizard and welcome onboarding Step 4 share `ExtensionSetupStage` and detect installs without requiring a page reload.

## Status
**Accepted** (2026-12-12)

## Context
Cue2Code Bridge is the browser extension that lets the app reach LeetCode and Advent of Code through the user's browser. Before this change its setup lived in two places: a collapsed "Extension setup" disclosure on Settings › Connections, and the bridge empty states on the problem list and the Advent of Code page. The first-run onboarding had four steps and mentioned the extension only as a LeetCode status row on its last step. A new user could finish onboarding without the extension and then meet an empty problem list.

Setting the extension up takes three things, in order, and the app could already tell them apart:

1. The extension is installed and turned on (`ping` answers).
2. The user has allowed at least one site. Site access is an optional host permission, granted in the extension's own setup tab, which the extension opens when it is installed.
3. The user is signed in to that site in the same browser.

`probeLeetCodeBridge` and `probeAocBridge` report all three. Each probe returns at the permission check, before it contacts the site.

One fact was measured before the design was fixed. With the real extension (v0.4.0) loaded into a throwaway browser profile while the app was already open, the page reached the extension without a reload and the setup screen moved on 1.5 seconds after the install. The earlier copy told people to refresh the page; that was not needed.

## Decision
1. **Three stages, derived from the two probes.** `deriveExtensionSetup(leetcode, aoc?)` in `lib/extension-setup.ts` computes Install, Site access, and Sign in directly from live browser state without persistent flags.
2. **Its own screen at `/extension`.** `ExtensionSetupWizard` (`components/extension-setup.tsx`) uses the onboarding shell and auto-advances across stages while locking future stages until prerequisites complete.
3. **An optional step in the welcome onboarding.** Extension is step 4 of 5, reusing `ExtensionSetupStage` under `ExtensionStageTrail` with `"Skip — set up later"` until detected.
4. **Sign-in is encouraged once the extension is detected and a site is allowed.** Sign in rows show filled site sign-in buttons while keeping the footer Done/advance button secondary until allowed sites sign in.
5. **Progress is noticed without a reload.** `useExtensionSetupWatch` polls the extension every 3 seconds for sites awaiting permission while visible, stopping once granted; login watchers detect sign-ins.
6. **The newer of the two answers decides whether the extension is there.** `latestAnswer` compares `checkedAt` timestamps across independent site probes, ignoring `"checking"` probes.
7. **One place owns each message.** Settings › Connections owns `"Browser extension"` actions while unlinked site cards read `"Cue2Code Bridge required"` without duplicate buttons; catalog and AoC link to `/extension`.
8. **The store link depends on configuration.** `getStoreExtensionId()` picks the store URL when configured or falls back to GitHub releases (`EXTENSION_RELEASES_URL`) and `spikes/leetcode/extension`.
9. **Optional connectors look optional.** LeetCode comes first. Puzzle sites and local AI carry an Optional tag, and a site nobody added is neutral, not a warning. Any one allowed site still completes the access stage.

## Alternatives considered
- **A "Set up later" button for each puzzle site.** Rejected because leaving a site alone already does that, and the Puzzles pages link to setup when a site needs it.
- **Make the extension a required onboarding step, or chain the setup screen after onboarding.** Rejected because demo problems, library history, and public AoC work without the extension.
- **Keep setup as a disclosure on Settings › Connections.** Rejected because hiding instructions inside a collapsed panel gave no stage progress.
- **One step per site (LeetCode, then Advent of Code).** Rejected because installation is shared and single-site users would block on the other site.
- **A single page with a checklist.** Rejected on `/extension` so each stage stays short inside the shared onboarding card shell (while onboarding Step 4 uses `ExtensionStageTrail`).
- **Ask the user to refresh after installing.** Rejected after measuring reload-free detection on v0.4.0.
- **Keep checking on a timer after access is granted, or check through the app server.** Rejected to protect external site rate limits and let idle app servers sleep.
- **Store setup progress in the profile.** Rejected because stored state diverges as soon as an extension is removed or disabled.
- **Have the page open the extension's setup tab, or request site access from the page.** Deferred because both require extension protocol changes while install already opens setup.

## Consequences
- `/extension` joins [[interfaces/workspace-route-contract|the workspace route contract]], reserving that path across wrapper hosts.
- Welcome onboarding has five steps whose chips collapse at `1240px` (`1360px` with host account link), and `/extension` chips collapse at `960px`, superseding [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]].
- Ready lists the extension as an editable summary row instead of a separate LeetCode row, and copy says `"then check again"` instead of `"then refresh this page"`.
- `bridge()` treats dropped `chrome.runtime` connections as a missing extension; existing v0.4.0 extension copy still mentions refreshing Connections until updated.
- Tests in `tests/extension-setup.test.ts` and `tests/routes.test.ts` cover derivation, removal, store IDs, `/extension` routing, and timing probes.

> [!info]- Details: screen chrome, store fallback, and timing benchmarks
> - **Screen controls**: `/extension` renders the wordmark, 3 step chips, `"Check again"`, Back, and Continue/Done; stepping back pins `chosen` rather than overriding live progress. Both LeetCode and AoC sign-ins stay optional (1 site access satisfies Site access, Done is always clickable on Sign in).
> - **Store fallback**: Configured IDs (`getStoreExtensionId()`, excluding dev IDs) open `"Open Chrome Web Store"`; unset builds show `"Open the download page"`, `EXTENSION_RELEASES_URL`, zip load-unpacked instructions, and local `spikes/leetcode/extension` hint (earlier instructions named only the checkout folder).
> - **Measured timings (1440 / 1024 / 760)**: install detected in ~2.7s, site access in ~3s, sign-in in ~1.5s without reload; 10s idle on Install and Sign in emitted zero app-server requests. `tests/extension-setup.test.ts` covers stage derivation, probe order, stale answers, mid-request removal, and store links; `tests/routes.test.ts` tests `/extension`.

Presentation follows [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]. The screens are described in [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]].
