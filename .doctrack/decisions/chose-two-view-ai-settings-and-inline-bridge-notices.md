---
type: decision
status: accepted
date: 2026-12-11
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/storage-and-profiles]]"
  - "[[features/leetcode-bridge-and-catalog]]"
  - "[[features/advent-of-code-workbench]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Two Views for AI Settings and Inline Notices for Bridge States"
summary: "Settings › AI is two views."
---

# Decision: Chose Two Views for AI Settings and Inline Notices for Bridge States

> [!abstract] At a glance
> Splitting Settings › AI into mounted Models and Providers views brought page height under bounds while keeping unsaved model edits intact. Standardized bridge banners, `500` Mantine theme weights, and clean type scale tokens unified Preferences, Onboarding, and Connections.

## Status
**Accepted** (sixth UI quality pass, 2026-12-11)

## Context
Between 2026-12-10 and 2026-12-11 Settings was reorganised into the tabs Profiles, Account, AI, IDE, Connections, Data & snapshots and Reports; profile management moved into Settings with a typed-`DELETE` confirmation; an optional host AI policy (managed or custom) was added; and the problem list and Advent of Code began to depend on the browser bridge being reachable. None of that work changed the stylesheet.

A walkthrough of 61 routes at 1440, 1024 and 760px found no page overflow, no text below 12px and no console errors. It found one page over the length guideline: Settings › AI at 1,839px (1,986px at 1024, 2,562px at 760), because model settings, the learning team and the provider connectors were stacked on one page.

States that need a fixture (a faked bridge, a host AI policy, an open dialog) showed the rest:

- In the "Manage profiles" dialog the delete confirmation (label, field and two buttons) needed more than the dialog's 520px and overlapped the profile name.
- In Settings › Profiles the profile list sat outside any card, with "New profile" floating below it.
- The AI mode options were raw browser checkboxes.
- The problem list signed out of LeetCode showed a tall empty-state panel directly above a list that still worked. A failed list request printed bare text and a button. While the bridge was being checked the page was blank.
- Advent of Code used different words for the same bridge states ("Extension setup" where the problem list says "Open extension setup"), and its signed-out prompt on a day page was a sentence-long button touching the heading.
- "Refresh runtimes" and "Check again" carried the arrow that means "opens in a new tab". The Advent of Code status read "★ 6".

A probe of computed styles then found text heavier than the app's two weights: every Mantine `Title` (settings card titles) asked for 700 and every `SegmentedControl` label for 600, both Mantine defaults, and `strong` in the setup steps and star counter asked for 700. Three sizes outside the scale had survived earlier passes because they were written in the `font:` shorthand (32px, and 15px twice).

## Decision
1. **Settings › AI is two views.** `AiSettingsSections` (`components/ai-connections.tsx`) switches between `"Models"` (`AgentSettings`) and `"Providers"` (`AiConnections`) via `SectionSwitch`, keeping both mounted (`hidden`) under `Workspace.aiSettingsSection` (hidden under managed policy).
2. **Profile management is one card.** Settings shows one header row with `"New profile"` above profile rows, matching the Manage profiles dialog.
3. **Typed confirmation opens inside its row.** The confirmation wraps onto a full-width `<label>` above the input, `"Delete profile"`, and `"Cancel"` buttons.
4. **One pattern per bridge state**, matching catalog and AoC: checking (`EmptyState` spinner in `Panel`), unreachable (`"Open extension setup"` + `"Check again"`), signed-out (`.inline-notice`), and failed request (`EmptyState` + retry).
5. **A button's icon says what it does.** `ArrowRight` opens app pages, `ArrowUpRight` opens new tabs, `RotateCcw` refreshes/checks, and `ChevronRight` marks clickable list rows (replacing new-tab arrows on catalog rows and Today's `"View progress"`).
6. **The theme and the base styles carry the weights.** `components/app-provider.tsx` (`fontWeights.medium`, `headings.fontWeight` = `"500"`) and `app/globals.css` (`strong, b` = `500`) align weights while keeping intentional `600` accents and `--text` inside setup steps.
7. **The scale applies to `font:` shorthands and to fluid sizes.** `.mini-stats strong` (28px), timers/accuracy (14px), and onboarding titles (28px, 24px `<=960px` instead of `clamp()`) snap strictly to scale steps.
8. **The onboarding header gives way to a host's account link.** With `with-account`, chips collapse to `"Step 1 of 4 · Language"` at 1180px (960px otherwise) so `"Account settings"` and `"Skip setup"` never wrap or clip.
9. **Small copy fixes.** AI modes use Mantine `Checkbox` controls, AoC reads `"6 stars"`, Settings › IDE matches `"Try demo exercise"`, and `"Open standalone IDE"` uses Mantine `Button`.

> [!info]- Details: Settings › AI subview routing and confirmation prompt
> - In custom mode, `"Manage connections"` opens Providers and `"Configure models"` opens Models (`AiSettingsSections`); `hidden` preserves unsaved `AgentSettings` edits.
> - Typed delete prompt reads `"Type DELETE to remove {name} and its practice data"`. `600` weights remain intentional on wordmark, dialog titles, avatar initials, and onboarding step numbers.

## Alternatives considered
- **Providers as its own Settings tab.** Rejected: the reorganisation put provider connectors under AI on purpose, and a provider only matters to the model choices beside it. A level-3 switch keeps them one click apart under the same tab.
- **Collapse parts of the AI page behind disclosures.** Rejected: people open this page to see which runtime is connected and which model each feature uses. A disclosure hides exactly that status.
- **Unmount the inactive AI view**, as `PageTabPanel` does. Rejected: `AgentSettings` keeps unsaved edits in component state, so switching to Providers and back would drop them.
- **Put the AI view in the URL.** Rejected: level-3 switches are local state everywhere else, and the two entry points that care set the view directly.
- **Keep the empty-state panel for a signed-out problem list.** Rejected: it put about 120px of "nothing here" above a list that works, and read as if the list were unavailable.
- **A toast for the signed-out state.** Rejected: it is a standing condition, not an event, and the toast deck is for events.
- **Mantine `Alert` for the notice.** Rejected: it brings a colour wash and a bold title, both removed in the polish pass.
- **Keep the delete confirmation on one line.** Rejected: label, field and two buttons do not fit 520px.
- **A second dialog for the delete confirmation.** Rejected: a dialog on top of the "Manage profiles" dialog, and the row already says which profile is being deleted.
- **Fix the weights per component in CSS.** Rejected: that is how the earlier passes left `Title`, `SegmentedControl` and about a hundred `strong` elements behind. A theme value and a base rule cover components that are not written yet.
- **Give `strong` the primary text colour everywhere.** Rejected: `strong` also sits inside coloured text (status lines, the amber star counter), where a colour of its own would be wrong. Colour emphasis stays a per-context rule.
- **Replace the "→" in "Agents → Usage" and "Details → Extension options".** Left as they are: there the arrow separates the steps of a path in a sentence and is not standing in for an icon.

## Consequences
- Settings › AI at 1440px: 1,839px → 1,380px (Models) and 900px (Providers). At 1024px 1,986px → 1,456px; at 760px 2,562px → 1,790px. With a host AI policy in custom mode the Models view is 1,522px.
- The Models view is still about 30px over the page-length guideline at 1440px. Its three cards (platform preset, feature configuration, learning team) are one task.
- The problem list signed out: 1,348px → 1,228px at 1440px, with the list directly under one 48px notice.
- The Models view's save bar is not visible while Providers is showing; unsaved model edits are kept and are there on return.
- Lowering `fontWeights.medium` and adding the `strong, b` rule changes every Mantine label and every `strong` that had no weight of its own from 600 to 500 across the app (the loaded faces stop at 600, so 700 was already drawn as 600).
- `tests/aoc-parser.test.ts` matches the new star label. No behaviour, API call or route changed.
- The Account tab and the onboarding "Account settings" link need a host-supplied panel; in the local app they were checked only by injecting the link into the page.
