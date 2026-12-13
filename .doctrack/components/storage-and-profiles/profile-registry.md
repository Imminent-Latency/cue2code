---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - lib/env.mjs
  - lib/env.d.ts
  - lib/profiles.ts
  - lib/practice-storage.mjs
  - lib/data-environment.ts
  - lib/browser-data.ts
  - app/api/profiles/route.ts
  - components/profile-switcher.tsx
  - tests/hosted-profiles.test.ts
last_updated: 2026-12-12
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]]"
  - "[[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]]"
  - "[[components/storage-and-profiles/data-management-ui|Data Management UI]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
depends_on:
  - "[[components/storage-and-profiles/http-and-validation|HTTP and Validation]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
related:
  - "[[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]"
  - "[[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]]"
aliases:
  - "Profile Registry"
summary: "Manages multi-profile directory and SQLite path resolution, atomic profiles.json registry CRUD, per-profile snapshot/backup primitives, per-profile environment extras (settings,..."
---

# Profile Registry

## Responsibility
Manages multi-profile directory and SQLite path resolution, atomic `profiles.json` registry CRUD, per-profile snapshot/backup primitives, per-profile environment extras (`settings`, `pages-import-preview.json`, `.generation`), browser `localStorage`/IndexedDB cleanup, the `/api/profiles` endpoint, and the `ProfileSwitcher` UI.

## Architecture & Directory Isolation

```mermaid
flowchart TD
    UI[profile-switcher] --> API["/api/profiles"]
    API --> PROFS[profile-registry]
    PROFS --> STOR[practice-storage]
    PROFS --> STORE[sqlite-attempt-store]
    PROFS --> ENV[data-environment]
    UI -. reload .-> BROWSER[browser-data]
    class PROFS,STORE internal-link;
```

Every profile isolates its own databases, backups, snapshots, and AoC workspaces inside `practiceHome()` (`lib/practice-storage.mjs`). Environment variable lookups across runtime modules and tools use `c2cEnv(suffix, ...legacyNames)` and `c2cEnvRaw(suffix, ...legacyNames)` from `lib/env.mjs`, checking `C2C_<SUFFIX>` first with silent fallback to legacy `DUO_*`, `CUE_DATA_DIR`, and `CUE2CODE_*` names:
- **Home resolution (`practiceHome()`)**: Uses `C2C_DATA_DIR` (falling back to `CUE_DATA_DIR` / `DUO_DATA_DIR`) if set; otherwise `~/Library/Application Support/Cue2Code` on macOS or `${XDG_DATA_HOME:-~/.local/share}/cue2code` on Linux, falling back to the legacy `DuoLeetCode`/`duoleetcode` folder if it already exists.
- **Directory mapping (`profileDir(id)`)**: `"default"` (`DEFAULT_PROFILE_ID`) uses `practiceHome()` directly; named profiles use UUID v4 IDs matching `/^[a-f0-9-]{36}$/` under `<practiceHome>/profiles/<id>/`.
- **Database paths per profile**:
  - `practiceFileFor(id)` → `practice.sqlite`
  - `sandboxFileFor(id)` → `sandbox.sqlite`
  - `aocFileFor(id, sandbox)` → `aoc.sqlite` or `sandbox-aoc.sqlite`
  - `aocWorkspacesRootFor(id, sandbox)` → `aoc-workspaces/` or `sandbox-aoc-workspaces/`
  - `diagnosticsFileFor(id, sandbox)` → `diagnostics.sqlite` or `sandbox-diagnostics.sqlite`
  - `backupDir(id)` → `<profileDir>/backups/` (or `$C2C_BACKUP_DIR[/profiles/<id>]`)
- **Env-var locks**: Setting `C2C_DATABASE` overrides `practiceFile()`, derives sibling `.sandbox.sqlite`/`.aoc.sqlite`/`.aoc-workspaces` paths, makes `readProfileRegistry()` return a synthetic Default-only registry, and causes `assertMutableRegistry()` in `lib/profiles.ts` to reject profile mutations. Setting `C2C_MODE=test` activates `sandboxMode()`, blocking profile create/switch/rename/delete in `app/api/profiles/route.ts`.

## Internal Logic

### Registry & Profile Lifecycle (`lib/profiles.ts`, `lib/practice-storage.mjs`)
- **Atomic Registry Persistence**: `writeProfileRegistry()` writes `<practiceHome>/.profiles-<uuid>.tmp` (`0o600`) and atomically `renameSync`s to `profiles.json`. `readProfileRegistry()` filters invalid IDs/blank names and guarantees `"default"` exists.
- **Read-Only Summary (`summarizeProfile()`)**: Checks `globalThis.duoPracticeStores` for an open cached `AttemptStore`; otherwise opens the inactive profile's `practice.sqlite` with `{ readOnly: true }` to inspect `library_meta` (`onboarding_state`, `practice_language`), `practice_launches`, and non-demonstration `attempts` counts. Both cached and uncached profile summaries call the same read-only SQL counter.
- **Create (`createProfile()`)**: Validates name via `profileNameSchema` (1–40 trimmed chars), locates a catalog source (active profile or fallback Default profile), appends the new UUID profile as active in `profiles.json`, opens `database("practice")`, and copies the problem catalog via `nextStore.ratings.copyCatalogFrom()`. On failure, rolls back `profiles.json`, closes stores (`closeProfileStores`, `closeProfileTraceStores`, `closeProfileAocStores`), and deletes `profileDir(id)`.
- **Switch / Rename / Delete**: `switchProfile()` updates `activeProfileId` and `lastUsedAt`. `renameProfile()` updates `name`. `deleteProfile()` rejects `DEFAULT_PROFILE_ID`, switches `activeProfileId` to `"default"` if deleting the active profile, closes practice/trace/AoC SQLite handles, and removes both `profileDir(id)` and `backupDir(id)`.
- **Language Resolution (`resolveProfileLanguage`, `setActiveProfileLanguage`)**: Reads/writes `practice_language` in `db.ratings`; for the Default profile without `C2C_DATABASE`, mirrors `defaultLanguage` into global `agent-settings-store`.

### Verified SQLite Snapshots & Legacy Split (`lib/practice-storage.mjs`)
- **`snapshot(source, destination, transform?, replace=false)`**: Opens `source` read-only, runs `VACUUM INTO` to a hidden `.snapshot-<uuid>` (`0o600`), optionally executes `transform(copy)` under `PRAGMA journal_mode=DELETE; foreign_keys=ON`, verifies via `checkSnapshot()` (`PRAGMA quick_check === "ok"`, `PRAGMA foreign_key_check`, and `SELECT` probes on `attempts`, `events`, `checkpoints`), then publishes atomically via `renameSync` (`replace=true`) or `linkSync` (`replace=false`, throwing `EEXIST` if target exists), cleaning up `-wal`/`-shm`/`-journal` temp files.
- **`bootstrapLegacy(legacy)`**: Splits a pre-profile legacy SQLite database into `defaultPractice` and `defaultSandbox` from a verified `legacy-before-separation.sqlite` snapshot, stripping `historical_evidence` and personal coaching memory tables (`coaching_memories`, `skill_evidence`, etc.) from the sandbox split.
- **Backups**: `dailyBackup()` overwrites `practice-YYYY-MM-DD.sqlite` (`replace=true`); `manualBackup()` writes a non-overwriting `practice-manual-YYYY-MM-DD-<8hex>.sqlite`; `latestBackup()` returns the newest matching backup file.

### Profile Environment, Browser State, API & UI
- **`lib/data-environment.ts`**: Tracks `snapshotHome()`, `.pending-operation.json` (`operationJournal()`), `.generation` token (`dataGeneration()`, prefixed with `${profileId}:` for non-default profiles, rotated via `advanceGeneration()`), and `readExtras()`/`writeExtras()` for `agent-settings-store` + `pages-import-preview.json` (preserving host `defaultLanguage` when reading/writing non-default profiles).
- **`lib/browser-data.ts`**: Maps canonical and legacy open-attempt `localStorage` keys (`c2c-open-attempt`/`c2c-test-open-attempt` and legacy `duo-*` for default; `c2c-practice-open-attempt-${profileId}`/`c2c-test-open-attempt-${profileId}` and legacy `duo-*` for others), runs idempotent `migrateLegacyDuoStorage()` on client mount to migrate `duo-*` preferences, split keys, help recovery drafts, and intake drafts to `c2c-*`, captures/restores `browserPreferenceKeys` + `c2c-reflection-intake-*` entries (`captureBrowserData`, `finishDataChange`, accepting legacy `duo-*` keys via `normalizeBrowserDataKey()`), and purges affected `attemptId` records from IndexedDB `duoleetcode-recovery` (`events` store). `clearProfileBrowserData()` clears profile-scoped keys and recovery events.
- **`app/api/profiles/route.ts`**: Local-only (`localRequest(req)`) `GET` and `POST` (`action`: `create | switch | rename | delete | set-language`). Returns `reloadRequired: true` for `create`, `switch`, and `delete`. `assertProfileManagement()` answers 501 unless `profileManagementAvailable()` holds: the runtime has local profiles, or it supplies a profile host.
- **`components/profile-switcher.tsx`**: Renders `ProfileSwitcher` (`sidebar`, `pill` and `settings` variants) with Mantine `Menu` and `Modal` workflows for creating, switching, renaming and deleting profiles while honoring `sandboxMode` and `lockedToEnvDatabase`. `menuExtras` appends entries after the profile actions (the sidebar passes Settings, Docs and a host's account entries). With extras the trigger stays enabled while the app is busy and the profile items carry the disabled state; the profile section is left out when there is one profile and `managementAvailable` is `false`; and before profiles have loaded the sidebar shows a "Menu" trigger holding only the extras. The `settings` variant is one bordered card whose first row holds the title, help and "New profile"; the "Manage profiles" dialog shows the same rows under a one-line intro. Deleting needs the word `DELETE` typed: the row gains the class `confirming` and wraps, with a full-width `<label class="profile-delete-prompt">` naming the profile above the field, "Delete profile" and "Cancel", so it fits the 520px dialog.

## Relationships
- **Part of**: [[features/storage-and-profiles|Storage and Profiles]]
- **Used by**: [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]], [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]], [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]], [[components/storage-and-profiles/data-management-ui|Data Management UI]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Depends on**: [[components/storage-and-profiles/http-and-validation|HTTP and Validation]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-settings-store`, `agent-traces`), [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] (`skill-ratings`)
- **Concepts & Decisions**: [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]], [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]]

When local profile management is disabled, the workspace summarizes the bound practice store. Its language, onboarding state and non-demo attempt count come from that store. The runtime can supply a stable browser-safe `practiceProfileId` for resume and feedback state. Local profiles continue to use the filesystem registry. The browser carries an older default resume pointer forward only when the active store contains that attempt, and only for the default profile.

### Host-managed profiles
When the runtime turns local profiles off and sets `PlatformContext.practiceProfiles`, `lib/profiles.ts` serves the same operations from that host instead of the registry file (see [[decisions/chose-host-managed-practice-profiles|Chose a Host-Managed Practice Profile Seam]]):
- **`listProfiles()`** → `listHostedProfiles(host)`: the host's records, each summarized from its own store. The bound profile is read from the ambient store, the others inside `host.withProfile`. A profile that cannot be read is listed with empty figures. `managementAvailable` is `true`.
- **`createProfile(name)`**: `host.create`, then `copyCatalogFrom` the current profile inside `host.withProfile`, then `host.select`. A failure calls `host.remove` and rethrows.
- **`switchProfile` / `renameProfile`**: `host.select` / `host.rename`.
- **`deleteProfile`**: refuses the default profile, calls `host.remove`, then lists what remains with the default profile active. It never opens the removed profile's store.

The active profile in a response is the one the request was bound to (`practiceProfileId`), except after `create`, `switch` and `delete`, where it is the profile the page continues in. For those three the route's `profileChange()` also sets `X-C2C-Data-Generation` to that profile when `profilesHostManaged()` holds, so the browser client's next requests name it.
