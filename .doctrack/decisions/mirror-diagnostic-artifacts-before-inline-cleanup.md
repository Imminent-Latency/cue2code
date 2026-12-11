---
feature: diagnostics-feedback-and-reports
type: decision
status: accepted
last_updated: 2026-12-11
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
---

# Mirror Diagnostic Artifacts Before Inline Cleanup

The first artifact migration copies verified, policy-compliant diagnostic bodies into content-addressed JSON objects scoped by diagnostics database. SQLite publishes a reference only while the source bytes still match. Reports and feedback retain inline bytes so older readers and portable recovery continue to work. This window also prevents a stale artifact from shadowing a newer inline feedback update.

Immediate reference-only writes would strand older readers and the current profile snapshot format. Copying the raw diagnostics database into an archive would also carry legacy opaque attachments and retain a dependency on the source object store. The diagnostic bundle archive instead records independently restorable JSON bodies and skips legacy screenshot attachments. See [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]].
