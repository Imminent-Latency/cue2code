---
type: decision
status: accepted
date: 2026-12-12
related_features:
  - "[[features/platform-runtime-and-blob-seams]]"
  - "[[features/storage-and-profiles]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose a Host-Managed Practice Profile Seam"
summary: "The host owns the list, the selection and the storage."
---

# Decision: Chose a Host-Managed Practice Profile Seam

> [!abstract] At a glance
> Hosted runtimes manage profile lists, ownership checks, and bound storage through `PlatformContext.practiceProfiles` (`PracticeProfileHost`) while `lib/profiles.ts` retains catalog seeding and UI payload formatting. Generation headers isolate open tabs across profile switches so active attempts never write into the wrong store.

## Status
**Accepted** (2026-12-12)

## Context
The local app keeps practice profiles in a registry file and one folder of databases per profile. A runtime that turns `localProfiles` off binds storage itself for each request, so it had exactly one profile: `/api/profiles` answered 501 and the profile menu showed a single entry.

Such a runtime may still want several profiles for one person. It cannot use the local registry, because where the profiles are listed, who may open them and where their data lives are the runtime's own concerns.

## Decision
1. **The host owns the list, the selection and the storage.** `PlatformContext.practiceProfiles` is an optional `PracticeProfileHost` with `list`, `create`, `select`, `rename`, `remove` and `withProfile`. The host decides which profiles the caller may see, gives each one its own databases and binds one of them to every request through the existing storage seam and `practiceProfileId`.
2. **The app keeps the practice behaviour.** `lib/profiles.ts` summarizes each profile (language, onboarding, attempt count), seeds a new profile with the current profile's problem catalog and none of its history, and returns the same `ProfilesPayload` the local registry does. The profile menu and Settings › Profiles need no hosted variant.
3. **`withProfile` is the only way into another profile.** The app reads another profile's store only to summarize it or to seed it, always through `host.withProfile(id, fn)`, so the host checks ownership in one place.
4. **Creating is undone when seeding fails.** `createProfile` calls `host.create`, seeds inside `withProfile`, then `host.select`. Any failure calls `host.remove` and rethrows, so a half-made profile is never selected.
5. **An open page keeps the profile it loaded, and a profile change moves only the page that made it.** `select` updates new pages while `create`/`switch`/`delete` return `reloadRequired` and `X-C2C-Data-Generation` (`profileChange()`), pinning other open tabs cleanly.

> [!info]- Details: generation header isolation across tabs
> - The initiating browser tab adopts the new `X-C2C-Data-Generation` token for in-place reloads, matching the local registry's token rotation. Other open tabs keep sending their loaded generation header so removed profiles fail closed instead of mutating another profile's store.
6. **A removed profile is never read again.** After `host.remove` the app lists the remaining profiles and presents the default one as active. It does not open the removed profile's store, even when the request was bound to it.
7. **One unreadable profile does not hide the rest.** A profile whose store cannot be summarized is listed with empty figures.
8. **The route follows the host.** `/api/profiles` is available when the runtime has local profiles or a profile host, and answers 501 otherwise.

## Alternatives considered
- **Let the host answer `/api/profiles` itself.** Rejected: every host would rebuild the summaries, the catalog seeding and the payload the UI reads, and the two copies would drift.
- **Reuse the local registry with a host-chosen folder.** Rejected: it assumes a filesystem, one registry file and local SQLite, none of which a host with remote storage has.
- **Make the selected profile part of the URL.** Rejected: every link, redirect and saved resume pointer would need the profile, and a shared link would carry it.
- **Switch every open page at once.** Rejected: a page that silently changes profile under an unsaved attempt writes that attempt into the wrong history. A page keeps its profile until it reloads.
- **Reload the whole page after a profile change.** Rejected: the local app reloads its state in place, and a host can name the next profile in the response it already sends. One client path serves both.
- **A capability flag for hosted profiles.** Rejected: the host object is the capability. A flag could be set without one.

## Consequences
- A host adds profiles by implementing one interface. Hosts without it, and the local app, behave as before.
- Requests that carry no data-generation header (a download link, an image) follow the host's current selection, which may differ from the page that issued them when another page switched profiles.
- The default profile cannot be removed; the host reports which one it is with `isDefault`.
- The browser carries an older default resume pointer forward for the default profile whenever its ID is host-assigned, with or without other profiles.
- A page that removes the profile it is in continues in the default profile, whichever profile the host has selected for new pages.
- Covered by `tests/hosted-profiles.test.ts` (route availability, create with seeding and selection, the generation each response names, switch, rename, delete, rollback, unreadable profile).
