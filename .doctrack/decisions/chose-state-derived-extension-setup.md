---
type: decision
status: accepted
date: 2026-12-12
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/leetcode-bridge-and-catalog]]"
  - "[[features/advent-of-code-workbench]]"
last_updated: 2026-12-12
tags:
  - doctrack/type/decision
  - doctrack/status/accepted
  - doctrack/audience/agent
aliases:
  - "Decision: Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step"
summary: "Three stages, derived from the two probes. deriveExtensionSetup(leetcode, aoc?) in lib/extension-setup.ts returns the stages Install, Site access and Sign in, the status line for each, and which stage is next."
---

# Decision: Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step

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
1. **Three stages, derived from the two probes.** `deriveExtensionSetup(leetcode, aoc?)` in `lib/extension-setup.ts` returns the stages Install, Site access and Sign in, the status line for each, and which stage is next. Nothing about setup progress is stored: the browser is the record.
2. **Its own screen at `/extension`.** `ExtensionSetupWizard` (`components/extension-setup.tsx`) uses the onboarding shell: the wordmark, three step chips, one card, and a footer with Back, "Check again" and Continue or Done. It shows the next unfinished stage and moves on by itself when the extension reports progress. Stepping back pins the screen to the chosen stage. A later stage stays locked until the earlier ones are done.
3. **An optional step in the welcome onboarding.** "Extension" is step 4 of 5, before Ready. It shows the same stage body (`ExtensionSetupStage`) under a compact three-item trail (`ExtensionStageTrail`). The advance button reads `"Skip — set up later"` until the extension is detected.
4. **Sign-in is encouraged once the extension is detected and a site is allowed.** The Sign in stage shows one row per site with a filled "Sign in to LeetCode" or "Sign in to Advent of Code" button. The footer's advance button is secondary until every allowed site is signed in, so the sign-in buttons are the only filled buttons on the screen. Both sign-ins stay optional: Site access is done with one site allowed, and Done is always available on the last stage.
5. **Progress is noticed without a reload.** `useExtensionSetupWatch` asks the extension every 3 seconds, only for a site that is still waiting for access and only while the tab is visible. It sends nothing to the app server and stops for a site once access is granted. Sign-in is picked up by the existing login-window watchers and the check on window focus.
6. **The newer of the two answers decides whether the extension is there.** The probes run separately, so after the extension is removed only the site that was checked again knows. `latestAnswer` compares `checkedAt`, and a probe that has not answered yet decides nothing.
7. **One place owns each message.** Settings › Connections has a "Browser extension" card with the install status, "Open extension setup" and, while the extension is not reachable, "Check again". While it is not reachable the LeetCode and Advent of Code cards say "Cue2Code Bridge required" and carry no buttons. The problem list and the Advent of Code page open `/extension` from their bridge states.
8. **The store link depends on configuration.** `getStoreExtensionId()` returns the first configured extension ID that is not the development ID. With one, the Install stage shows "Open Chrome Web Store" and store instructions. Without one, it shows "Open the download page", a link to the repository's releases page (`EXTENSION_RELEASES_URL`), and the steps for unzipping the published package and loading it unpacked; a local checkout can use `spikes/leetcode/extension` instead. The first version of these steps named only the checkout folder, which a user of a hosted build does not have.

## Alternatives considered
- **Make the extension a required onboarding step, or chain the setup screen after onboarding.** Rejected. The extension is optional: the demo problem, the practice library and the public Advent of Code calendar work without it. A required step would block a first session on a browser install.
- **Keep setup as a disclosure on Settings › Connections.** Rejected. It was hidden by default, mixed instructions with status, and showed no progress.
- **One step per site (LeetCode, then Advent of Code).** Rejected. Installing is shared, so the steps would repeat, and a person who uses one site would be stalled by the other.
- **A single page with a checklist.** Rejected for the dedicated screen, where one stage at a time matches the onboarding it sits beside and keeps each stage's instructions short. The onboarding step does use a compact trail, because it is already one step of a longer flow.
- **Ask the user to refresh after installing.** Rejected after the measurement above.
- **Keep checking on a timer after access is granted, or check through the app server.** Rejected. A timer that reaches a site risks its rate limit, and timer-driven requests to the app server would keep a host that sleeps when idle awake. The watch therefore talks only to the extension and only until access is granted.
- **Store setup progress in the profile.** Rejected. Stored progress goes stale as soon as the extension is removed, turned off or loses a permission.
- **Have the page open the extension's setup tab, or request site access from the page.** Not done here. Both need a new operation in the extension and a new extension release. The extension already opens its setup tab on install, which covers the first run.

## Consequences
- `/extension` is part of [[interfaces/workspace-route-contract|the workspace route contract]]. A host that wraps the app must leave that path to it.
- The welcome onboarding has five steps. Its step chips collapse to "Step N of 5 · Label" at 1240px and below, or at 1360px and below when a host's account link is shown. The setup screen's three chips collapse at 960px and below. These widths replace the ones recorded for four steps in [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]].
- The Ready step lists the extension as a summary row with "Edit" and no longer shows a separate LeetCode connection row.
- Bridge messages say "then check again" where they said "then refresh this page".
- `bridge()` treats a browser that drops `chrome.runtime` while a request is open as a missing extension. This happens when the extension is removed with the page open.
- The extension's own setup tab still tells people to return to Settings › Connections and refresh. That is accurate but out of date, and it changes with the next extension release.
- Behaviour is covered by `tests/extension-setup.test.ts` (stage derivation, either probe answering first, the stale-answer case, removal during a request, the store link) and `tests/routes.test.ts` (`/extension`).
- Measured in a browser at 1440, 1024 and 760px with a stand-in extension: an install was noticed in about 2.7 seconds, site access in about 3 seconds and a sign-in in about 1.5 seconds, all without a reload. Ten idle seconds on the Install stage and ten on the Sign in stage produced no requests to the app server.

Presentation follows [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]. The screens are described in [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]].
