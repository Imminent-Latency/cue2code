---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: decision
status: accepted
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Mirror Diagnostic Artifacts Before Inline Cleanup"
summary: "The first artifact migration copies verified, policy-compliant diagnostic bodies into content-addressed JSON objects scoped by diagnostics database."
---

# Mirror Diagnostic Artifacts Before Inline Cleanup

> [!abstract] At a glance
> Diagnostic artifacts mirror verified JSON bodies into content-addressed storage per diagnostics library while keeping inline rows readable during migration. Practice and Test archives remain separate and restorable inside a single SQLite transaction without touching legacy screenshots.

The first artifact migration copies verified, policy-compliant diagnostic bodies into content-addressed JSON objects scoped by diagnostics database. SQLite publishes a reference only while the source bytes still match. Reports and feedback retain inline bytes so older readers and portable recovery continue to work. This window also prevents a stale artifact from shadowing a newer inline feedback update.

Immediate reference-only writes would strand older readers and the current profile snapshot format. Copying the raw diagnostics database into an archive would also carry legacy opaque attachments and retain a dependency on the source object store. The diagnostic bundle archive instead records independently restorable JSON bodies and skips legacy screenshot attachments. See [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]].

Settings offers diagnostic archives as separate Practice and Test exports. An add-only restore avoids taking ownership of existing diagnostic objects and avoids deleting captured screenshots. A single SQLite transaction provides rollback for both tables in the chosen library. Combining both diagnostics libraries with practice history in the same file would change the existing snapshot contract and require a cross-database recovery journal.
