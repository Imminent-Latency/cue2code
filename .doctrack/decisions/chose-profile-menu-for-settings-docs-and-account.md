---
type: decision
status: accepted
date: 2026-12-11
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/storage-and-profiles]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose the Profile Menu for Settings, Docs and Account Entries"
summary: "The sidebar lists only practice destinations."
---

# Decision: Chose the Profile Menu for Settings, Docs and Account Entries

> [!abstract] At a glance
> Moving Settings, Docs, and host `Workspace.accountMenu` actions into the footer profile menu keeps primary navigation strictly focused on practice destinations. Fixed single-profile hosts omit redundant profile rows while keeping the menu accessible when background tasks run.

## Status
**Accepted** (2026-12-11)

## Context
The sidebar listed the practice destinations (Today, Problem library, Advent of Code, Progress, and Agents and the Eval suite when shown), then a divider, then Settings and Docs. The profile switcher sat alone at the foot of the sidebar.

A host can put an account page in Settings through `Workspace.accountSettings`. Signing out lived on that page, three clicks from anywhere: Settings, the Account tab, then the button. During onboarding the only route was a text link in the header to the same page. A host had no other place in the shell for account actions.

## Decision
1. **The sidebar lists only practice destinations.** Settings and Docs are entries of the profile menu at the foot of the sidebar, after the profile actions. `ProfileSwitcher` takes them as `menuExtras`.
2. **A host adds its own entries through `Workspace.accountMenu`.** They follow Settings and Docs after a divider. The same entries go into the onboarding header's profile pill, where they take the place of the account text link.
3. **A fixed single profile leaves the profile section out.** When there is one profile and the registry reports `managementAvailable: false`, a menu that has other entries shows no "Profiles" label, no profile row and no disabled "New profile" and "Manage profiles…". Without other entries the menu is unchanged.
4. **The menu is always reachable.** With other entries the trigger stays enabled while the app is busy; the profile items carry the disabled state. Before profiles have loaded, the sidebar shows a "Menu" trigger holding Settings, Docs and the host's entries.
5. **The trigger is named for what it opens.** "Profile menu (name)" when the menu has other entries, "Switch profile (name)" when it has only profiles.

## Alternatives considered
- **Keep Settings and Docs in the sidebar and add only the host's entries to the menu.** Rejected: the sidebar then mixes places to practise with configuration and reference, and the menu at the foot holds half of what people look for there.
- **A separate account button beside the profile switcher.** Rejected: two triggers side by side in a 248px sidebar, and nothing left of the second one once the sidebar narrows to icons at 900px.
- **Sign out as its own sidebar row.** Rejected: an action that ends the session would sit one row from the destinations people click all day.
- **Let the host replace the whole menu.** Rejected: the profile actions, Settings and Docs belong to the app and should read the same under every host.
- **Keep the disabled profile actions under a host with one fixed profile.** Rejected: three rows that can never do anything, above the entries people opened the menu for.

## Consequences
- Settings and Docs are two clicks from any page instead of one, and no sidebar row is highlighted while Settings is open. The breadcrumb and the page heading still name the page, and the Settings entry carries `aria-current="page"`.
- At 900px and below the sidebar shows icons only; Settings and Docs lose their icons there and are reached from the avatar.
- Signing out is two clicks from any page under a host that supplies the entry.
- The `.nav-divider` rule is gone. No route, API call or stored value changed.
